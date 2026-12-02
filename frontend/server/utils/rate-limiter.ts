// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { createHash, randomUUID } from 'crypto';
import { isIP, isIPv4, isIPv6 } from 'net';

import { RedisClientType } from '@redis/client';
import { type H3Event, getHeaders } from 'h3';

import {
  RateLimitRule,
  RateLimitResult,
  HttpMethod,
  RateLimiterConfig,
  RateLimitExclusion,
} from '../types/rate-limiter';

// Cloudflare overwrites CF-Connecting-IP; the ingress replaces X-Forwarded-For with its own peer.
export function getClientIp(event: H3Event): string {
  const cfConnectingIp = getHeaders(event)['cf-connecting-ip']?.trim();
  if (cfConnectingIp && isIP(cfConnectingIp)) {
    return cfConnectingIp;
  }

  const remoteAddress = event.node.req.socket?.remoteAddress;
  if (remoteAddress) {
    // Remove IPv6 prefix if present (::ffff:192.168.1.1 -> 192.168.1.1)
    return remoteAddress.replace(/^::ffff:/, '');
  }

  return 'unknown';
}

// Expands an IPv6 address (compressed, zone id or embedded IPv4 tail) into its eight 16-bit groups.
function parseIPv6(ip: string): number[] | null {
  let addr = ip.split('%')[0] ?? '';
  if (!isIPv6(addr)) return null;
  const v4 = addr.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (v4) {
    const [a, b, c, d] = v4.slice(1).map(Number) as [number, number, number, number];
    addr = `${addr.slice(0, -v4[0].length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const [head = '', tail] = addr.split('::');
  const headGroups = head ? head.split(':') : [];
  const tailGroups = tail ? tail.split(':') : [];
  const zeros =
    tail === undefined ? [] : Array(8 - headGroups.length - tailGroups.length).fill('0');
  return [...headGroups, ...zeros, ...tailGroups].map((group) => parseInt(group, 16));
}

// Returns the address as IPv4 (unwrapping ::ffff: mapped forms) or as IPv6 groups, or null if neither.
function parseIp(ip: string): { v4: string } | { v6: number[] } | null {
  if (isIPv4(ip)) return { v4: ip };
  const groups = parseIPv6(ip);
  if (!groups) return null;
  if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
    const [hi = 0, lo = 0] = groups.slice(6);
    return { v4: [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.') };
  }
  return { v6: groups };
}

function ipv6Prefix(groups: number[], bits: 48 | 64): string {
  return `${groups
    .slice(0, bits / 16)
    .map((g) => g.toString(16))
    .join(':')}::/${bits}`;
}

// One client is one IPv4 address or one IPv6 /64, since a single host can rotate through its /64.
export function getClientId(ip: string): string {
  const parsed = parseIp(ip);
  if (!parsed) return ip;
  return 'v4' in parsed ? parsed.v4 : ipv6Prefix(parsed.v6, 64);
}

/**
 * Returns the subnet a client's address belongs to: the /24 for IPv4 (e.g. "1.2.3" for "1.2.3.4")
 * and the /48 for IPv6. Returns null for unrecognized formats.
 */
export function getSubnet(ip: string): string | null {
  const parsed = parseIp(ip);
  if (!parsed) return null;
  return 'v4' in parsed ? parsed.v4.split('.').slice(0, 3).join('.') : ipv6Prefix(parsed.v6, 48);
}

/**
 * Gets and hashes the client IP address, salted with a secret.
 * We don't want to store raw IPs for GDPR compliance.
 * The idea of salting is to prevent rainbow table attacks if the hashes are ever leaked.
 * Perhaps a little too much for something like this, especially as the hashes are not even meant
 * to be stored for a long time, but it's here if we want it. We can just leave the secret empty
 * or set to a hard-coded random string in the configuration, if we don't care about this.
 *
 * @param event - The H3 event object
 * @param secret - Secret to salt the hash
 * @returns The hashed client IP address
 */
function getHashedClientIp(event: H3Event, secret: string): string {
  const input = `${getClientId(getClientIp(event))}:${secret}`;
  return createHash('sha256').update(input).digest('hex');
}

// Null when the request carries no client address (an in-process SSR fetch without forwarded headers).
export function getClientKey(event: H3Event, secret: string): string | null {
  return getClientIp(event) === 'unknown' ? null : getHashedClientIp(event, secret);
}

/**
 * Checks if a route matches a pattern (supports wildcards).
 *
 * @param route - The actual route path
 * @param pattern - The pattern to match against (supports * wildcard)
 * @returns true if the route matches the pattern
 */
function matchesRoute(route: string, rawPattern: string): boolean {
  // Routes arrive lowercased by normalizePath, so compare against a lowercased pattern too
  const pattern = rawPattern.toLowerCase();

  // Exact match
  if (route === pattern) {
    return true;
  }

  // Wildcard matching
  if (pattern.includes('*')) {
    const regexPattern = pattern
      .replace(/[.+?^${}()|[\]\\]/g, '\\$&') // Escape special regex chars
      .replace(/\*/g, '.*'); // Replace * with .*

    const regex = new RegExp(`^${regexPattern}$`);
    return regex.test(route);
  }

  return false;
}

// Rules and keys ignore query, fragment, trailing slash and case, so no variant opens a fresh bucket.
function normalizePath(path: string): string {
  const pathname = (path.split(/[?#]/)[0] ?? path).toLowerCase();
  return pathname.length > 1 ? pathname.replace(/\/+$/, '') || '/' : pathname;
}

/**
 * Finds the rate limit rule that applies to the current request.
 *
 * @param event - The H3 event object
 * @param rules - Array of rate limit rules
 * @returns The matching rule or null if no specific rule matches
 */
function findMatchingRule(event: H3Event, rules: RateLimitRule[]): RateLimitRule | null {
  const path = normalizePath(event.path);
  const method = event.method.toUpperCase() as HttpMethod;

  // Find the first matching rule
  for (const rule of rules) {
    // Check if route matches
    if (!matchesRoute(path, rule.route)) {
      continue;
    }

    // Check if method matches (if methods are specified)
    if (rule.methods && rule.methods.length > 0) {
      if (!rule.methods.includes(method)) {
        continue;
      }
    }

    // Found a match
    return rule;
  }

  return null;
}

/**
 * Checks if a request matches any exclusion rule.
 * If it does, the request should bypass rate limiting.
 *
 * @param event - The H3 event object
 * @param exclusions - Array of exclusion rules
 * @returns true if the request matches an exclusion and should bypass rate limiting
 */
function isExcluded(event: H3Event, exclusions: RateLimitExclusion[]): boolean {
  const path = normalizePath(event.path);
  const method = event.method.toUpperCase() as HttpMethod;

  for (const exclusion of exclusions) {
    // If no route matches, we don't need to check the request method and can continue to the next exclusion rule.
    if (!matchesRoute(path, exclusion.route)) {
      continue;
    }

    // If we got to this point, the route matched, so we need to check if the request method matches as well.
    if (exclusion.methods && exclusion.methods.length > 0) {
      if (!exclusion.methods.includes(method)) {
        continue;
      }
    }

    // Found a match - this request is excluded from rate limiting.
    return true;
  }

  // No exclusions matched, so the request is not excluded.
  return false;
}

/**
 * Hashes the subnet (/24 for IPv4, /48 for IPv6) of the client IP, salted with a secret.
 * Returns null if the IP is unrecognized (subnet limiting is skipped).
 *
 * @param event - The H3 event object
 * @param secret - Secret to salt the hash
 * @returns The hashed subnet or null
 */
function getHashedSubnet(event: H3Event, secret: string): string | null {
  const ip = getClientIp(event);
  const subnet = getSubnet(ip);
  if (!subnet) return null;
  return createHash('sha256').update(`${subnet}:${secret}`).digest('hex');
}

/**
 * checkRateLimitInRedis talks to Redis and does the math to check the rate limit for a request.
 * If we ever want to swap out Redis for another store, we can create a different
 * "checkRateLimitInX" function that implements the same logic using a different backend.
 *
 * @param hashedIp - The hashed IP address
 * @param key - The Redis key to use
 * @param maxRequests - Maximum requests allowed
 * @param windowSeconds - Time window in seconds
 * @param redisClient - The Redis client instance
 * @returns Rate limit check result
 */
async function checkRateLimitInRedis(
  hashedIp: string,
  key: string,
  maxRequests: number,
  windowSeconds: number,
  redisClient: RedisClientType,
): Promise<RateLimitResult> {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;

  // Create a unique key for this IP + route + method combination
  const redisKey = `ratelimit:${key}:${hashedIp}`;

  // Use Redis sorted set to track requests within the time window
  // Score is the timestamp, value is a unique identifier
  const requestId = `${now}-${randomUUID()}`;

  // Remove old requests outside the time window
  await redisClient.zRemRangeByScore(redisKey, 0, now - windowMs);

  // Add current request
  await redisClient.zAdd(redisKey, {
    score: now,
    value: requestId,
  });

  // Set expiration on the key (clean-up)
  await redisClient.expire(redisKey, windowSeconds + 10);

  // Count requests in the current window
  const count = await redisClient.zCount(redisKey, now - windowMs, now);

  // Calculate time until reset
  const oldestRequest = await redisClient.zRange(redisKey, 0, 0);
  let resetIn = windowSeconds;
  if (oldestRequest.length > 0) {
    const oldestScore = await redisClient.zScore(redisKey, oldestRequest[0]);
    if (oldestScore !== null) {
      resetIn = Math.ceil((oldestScore + windowMs - now) / 1000);
    }
  }

  const remaining = Math.max(0, maxRequests - count);
  const allowed = count <= maxRequests;

  return {
    allowed,
    limit: maxRequests,
    remaining,
    resetIn,
    current: count,
  };
}

/**
 * Main rate limiter function. Checks if a request should be rate limited.
 *
 * @param event - The H3 event object
 * @param rateLimiterConfig - The rate limiter configuration
 * @param redisClient - The Redis client instance
 * @returns Rate limit check result
 */
export async function checkRateLimit(
  event: H3Event,
  rateLimiterConfig: RateLimiterConfig,
  redisClient: RedisClientType,
): Promise<RateLimitResult> {
  // First check if the current route is excluded, and if so, bypass rate limiting.
  const exclusions = rateLimiterConfig.exclusions ?? [];
  if (isExcluded(event, exclusions)) {
    return {
      allowed: true,
      limit: Number.MAX_SAFE_INTEGER,
      remaining: Number.MAX_SAFE_INTEGER,
      resetIn: 0,
      current: 0,
    };
  }

  // Get hashed IP address for GDPR compliance.
  const hashedIp = getHashedClientIp(event, rateLimiterConfig.secret);

  const matchingRule = findMatchingRule(event, rateLimiterConfig.rules);

  // Determine limits to apply
  const maxRequests = matchingRule?.maxRequests ?? rateLimiterConfig.defaultLimit.maxRequests;
  const windowSeconds = matchingRule?.windowSeconds ?? rateLimiterConfig.defaultLimit.windowSeconds;

  // Key on the pathname so a changing query string or trailing slash never opens a fresh bucket;
  // a rule bucket pools every path it matches so new slugs, widgets or OG params add no budget
  const path = normalizePath(event.path);
  const method = event.method.toUpperCase();
  const key = matchingRule?.bucket
    ? `${method}:bucket:${matchingRule.bucket}`
    : `${method}:${path}`;

  // Subnet check first — rejects coordinated bot traffic before touching per-IP counters
  if (rateLimiterConfig.subnetLimit) {
    const hashedSubnet = getHashedSubnet(event, rateLimiterConfig.secret);
    if (hashedSubnet) {
      const subnetResult = await checkRateLimitInRedis(
        hashedSubnet,
        `subnet:${key}`,
        matchingRule?.subnetMaxRequests ?? rateLimiterConfig.subnetLimit.maxRequests,
        rateLimiterConfig.subnetLimit.windowSeconds,
        redisClient,
      );
      if (!subnetResult.allowed) {
        return subnetResult;
      }
    }
  }

  return checkRateLimitInRedis(hashedIp, key, maxRequests, windowSeconds, redisClient);
}
