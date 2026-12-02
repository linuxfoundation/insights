// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';

import tracer from 'dd-trace';
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  RouteOptions,
} from 'fastify';

import { dropRedisClient, getRedisClient, withTimeout, type RedisClient } from './clients/redis.js';
import { count } from './metrics.js';

// The two tiers of frontend/setup/caching.ts (ADR-0013).
export const LONG_TTL_SECONDS = 86_400;
export const SHORT_TTL_SECONDS = 3_600;

// Matched against the route template without its version prefix. The OSS index is checked first:
// its collections are curated index data, unlike user collections.
const LONG_ROUTES = /^\/(categories|leaderboards|oss-index)(\/|$)/;
// Collections stay uncached, as on the frontend, so an edit shows on the next request.
const UNCACHED_ROUTES = /(^|\/)collections(\/|$)/;
// Their metric routes take the hour like the project ones, since lib/widget-scope.ts checks the
// collection's visibility before the cache read.
const COLLECTION_METRIC_ROUTES = /^\/collections\/:slug\/(contributors|development|popularity)\//;

// Keeps a single large response from crowding the frontend's entries out of the shared Redis.
const MAX_ENTRY_BYTES = 1_000_000;
// A Redis that stops answering costs a request at most this before it falls back to Tinybird.
const REDIS_TIMEOUT_MS = 200;
// Caps what each TTL tier's entries hold in the shared Redis, however many distinct keys callers ask for.
export const CACHE_BUDGET_BYTES = 512 * 1024 ** 2;
// One LFID's share of a tier; past it, the caller's own oldest entries make room.
export const CALLER_BUDGET_BYTES = CACHE_BUDGET_BYTES / 16;
// Redis's own per-key and expiry overhead, so a tiny body still counts at its real cost.
const KEY_OVERHEAD_BYTES = 128;
// Bounds one write's work in Redis; a write that would need more evictions is skipped.
const MAX_EVICTIONS = 200;

type Lookup = 'hit' | 'miss' | 'bypass';

export function cacheTtl(routeUrl: string): number | undefined {
  const route = routeUrl.replace(/^\/[^/]+/, '');
  if (LONG_ROUTES.test(route)) {
    return LONG_TTL_SECONDS;
  }
  return UNCACHED_ROUTES.test(route) && !COLLECTION_METRIC_ROUTES.test(route)
    ? undefined
    : SHORT_TTL_SECONDS;
}

const sortedKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortedKeys);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortedKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
};

// Only declared query params count, since the schemas let unknown ones through and each would add
// an entry. The build keeps a deploy from serving a response an older build produced.
export function cacheKey(
  routeUrl: string,
  params: unknown,
  query: Record<string, unknown>,
  queryKeys: readonly string[],
): string {
  const declared = Object.fromEntries(queryKeys.map((key) => [key, query[key]]));
  const digest = createHash('sha256')
    .update(JSON.stringify(sortedKeys({ params, query: declared })))
    .digest('hex');
  return `insights-api:cache:${process.env.API_BUILD_SHA || 'local'}:${routeUrl}:${digest}`;
}

// Each tier keeps an index of its live entries scored by expiry, and a hash holding each entry's
// `<size>:<owner>`, the tier's bytes and each owner's bytes. Owners keep an index of their own.
const STORE_SCRIPT = `
local entryKey, tierIndex, meta = KEYS[1], KEYS[2], KEYS[3]
local entry, ttl, now, size = ARGV[1], tonumber(ARGV[2]), tonumber(ARGV[3]), tonumber(ARGV[4])
local tierBudget, callerBudget, maxWork, caller = tonumber(ARGV[5]), tonumber(ARGV[6]), tonumber(ARGV[7]), ARGV[8]

local function ownerIndex(owner) return tierIndex .. ':' .. owner end
local function used(field)
  local value = tonumber(redis.call('HGET', meta, field) or '0')
  if value < 0 then
    redis.call('HDEL', meta, field)
    return 0
  end
  return value
end
local function adjust(field, by)
  if redis.call('HINCRBY', meta, field, by) <= 0 then redis.call('HDEL', meta, field) end
end

-- Drops an entry from every index and count, and deletes it when asked.
local function forget(key, delete)
  redis.call('ZREM', tierIndex, key)
  local info = redis.call('HGET', meta, key)
  if info then
    local bytes, owner = string.match(info, '^(%d+):(.*)$')
    adjust('bytes', -tonumber(bytes))
    if owner ~= '' then
      redis.call('ZREM', ownerIndex(owner), key)
      adjust('bytes:' .. owner, -tonumber(bytes))
    end
    redis.call('HDEL', meta, key)
  end
  if delete then redis.call('DEL', key) end
end

-- Without its hash the index counts nothing, so it is dropped and the entries age out uncounted.
if redis.call('EXISTS', meta) == 0 then redis.call('DEL', tierIndex) end
for _, key in ipairs(redis.call('ZRANGEBYSCORE', tierIndex, '-inf', now, 'LIMIT', 0, maxWork)) do
  forget(key, false)
end

-- A key stored again replaces its earlier copy and that copy's count.
if redis.call('HEXISTS', meta, entryKey) == 1 then forget(entryKey, true) end

if size > tierBudget or (caller ~= '' and size > callerBudget) then return -1 end

-- The oldest entries of an index that free enough room, or nil when more than maxWork would.
local function oldest(index, field, budget)
  local need = used(field) + size - budget
  if need <= 0 then return {} end
  local keys = redis.call('ZRANGE', index, 0, maxWork - 1)
  if #keys == 0 then
    redis.call('HDEL', meta, field)
    return {}
  end
  local picked, freed = {}, 0
  for _, key in ipairs(keys) do
    picked[#picked + 1] = key
    freed = freed + tonumber(string.match(redis.call('HGET', meta, key) or '0:', '^(%d+):'))
    if freed >= need then return picked end
  end
  return nil
end

local evicted = 0
local function evict(keys)
  for _, key in ipairs(keys) do forget(key, true) end
  evicted = evicted + #keys
end

if caller ~= '' then
  local keys = oldest(ownerIndex(caller), 'bytes:' .. caller, callerBudget)
  if keys == nil then return -1 end
  evict(keys)
end
local keys = oldest(tierIndex, 'bytes', tierBudget)
if keys == nil then return -1 end
evict(keys)

local expiry, lifetime = now + ttl * 1000, ttl * 1000
redis.call('SET', entryKey, entry, 'EX', ttl)
redis.call('ZADD', tierIndex, expiry, entryKey)
redis.call('HSET', meta, entryKey, size .. ':' .. caller)
redis.call('HINCRBY', meta, 'bytes', size)
redis.call('PEXPIRE', tierIndex, lifetime)
redis.call('PEXPIRE', meta, lifetime)
if caller ~= '' then
  redis.call('ZADD', ownerIndex(caller), expiry, entryKey)
  redis.call('HINCRBY', meta, 'bytes:' .. caller, size)
  redis.call('PEXPIRE', ownerIndex(caller), lifetime)
end
return evicted
`;

const tierKey = (ttl: number) => `insights-api:cache-index:${ttl}`;
const tierMetaKey = (ttl: number) => `insights-api:cache-meta:${ttl}`;

export interface StoreResult {
  stored: boolean;
  evicted: number;
}

// Stores the entry within the tier budget and the caller's share, evicting the caller's own
// oldest entries first, then the tier's oldest. A null caller (auth disabled) has no share.
export async function storeEntry(
  redis: RedisClient,
  key: string,
  entry: string,
  ttl: number,
  caller: string | null,
  now = Date.now(),
): Promise<StoreResult> {
  // The key is held four times: the entry, both index members and its hash field.
  const size = Buffer.byteLength(entry) + 4 * Buffer.byteLength(key) + KEY_OVERHEAD_BYTES;
  const result = Number(
    await redis.eval(STORE_SCRIPT, {
      keys: [key, tierKey(ttl), tierMetaKey(ttl)],
      arguments: [
        entry,
        String(ttl),
        String(now),
        String(size),
        String(CACHE_BUDGET_BYTES),
        String(CALLER_BUDGET_BYTES),
        String(MAX_EVICTIONS),
        caller ?? '',
      ],
    }),
  );
  return { stored: result >= 0, evicted: Math.max(0, result) };
}

function report(route: string, lookup: Lookup): void {
  count('cache.lookups', { endpoint: route, result: lookup });
  tracer.scope().active()?.setTag('cache.result', lookup);
}

// Wraps each cacheable GET handler, so auth, the rate limit, the tier check and validation have all
// run before a cached response goes out. Redis trouble sends the request on to Tinybird.
export function cacheResponses(log: FastifyBaseLogger) {
  return (route: RouteOptions): void => {
    const ttl = cacheTtl(route.url);
    const querySchema = route.schema?.querystring as
      | { properties?: Record<string, unknown> }
      | undefined;
    if (ttl === undefined || ![route.method].flat().includes('GET')) {
      return;
    }
    // The schema says which inputs shape a response, so a route without one is left uncached.
    if (!route.schema || (querySchema && !querySchema.properties)) {
      return;
    }
    const queryKeys = Object.keys(querySchema?.properties ?? {});
    const handler = route.handler;

    route.handler = async function cached(
      this: FastifyInstance,
      request: FastifyRequest,
      reply: FastifyReply,
    ) {
      if (request.method !== 'GET' || !process.env.API_REDIS_URL) {
        return handler.call(this, request, reply);
      }
      const redis = getRedisClient(log);
      if (!redis.isReady) {
        report(route.url, 'bypass');
        return handler.call(this, request, reply);
      }
      const key = cacheKey(
        route.url,
        request.params,
        request.query as Record<string, unknown>,
        queryKeys,
      );
      const abandon = () => dropRedisClient(redis);

      try {
        const entry = await withTimeout(redis.get(key), REDIS_TIMEOUT_MS, abandon);
        if (typeof entry === 'string') {
          const body: unknown = JSON.parse(entry);
          report(route.url, 'hit');
          return body;
        }
      } catch (err: unknown) {
        request.log.warn({ err }, 'Response cache read failed');
        report(route.url, 'bypass');
        return handler.call(this, request, reply);
      }

      report(route.url, 'miss');
      const body: unknown = await handler.call(this, request, reply);
      if (reply.statusCode !== 200) {
        return body;
      }
      // Serialized with the route's response schema before the write, so a body the schema rejects
      // fails this request instead of every request until the entry expires.
      const entry = reply.serialize(body);
      try {
        if (typeof entry === 'string' && Buffer.byteLength(entry) <= MAX_ENTRY_BYTES) {
          const { stored, evicted } = await withTimeout(
            storeEntry(redis, key, entry, ttl, request.username),
            REDIS_TIMEOUT_MS,
            abandon,
          );
          if (!stored) {
            count('cache.budget_skips', { endpoint: route.url });
          }
          if (evicted > 0) {
            count('cache.evictions', { endpoint: route.url }, evicted);
          }
        }
      } catch (err: unknown) {
        request.log.warn({ err }, 'Response cache write failed');
      }
      return body;
    } as typeof handler;
  };
}
