// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';

import type { RedisClientType } from '@redis/client';
import type { H3Event } from 'h3';

import type { RateLimiterConfig } from '~~/server/types/rate-limiter';

import { getRedisClient } from './redis-client';

export interface ChatQuota {
  perMinute: number;
  perDay: number;
}

// A copilot question makes one stream call and one chart call.
export const CHAT_QUOTAS = {
  stream: { perMinute: 10, perDay: 200 },
  chart: { perMinute: 20, perDay: 400 },
} satisfies Record<string, ChatQuota>;

const WINDOWS = [
  { name: 'minute', seconds: 60, limitKey: 'perMinute' },
  { name: 'day', seconds: 86400, limitKey: 'perDay' },
] as const;

/**
 * Counts this request against the user's quota for the route and returns seconds to wait when over it.
 * Fixed windows keyed on the hashed user id, so source IP and query string don't matter.
 */
export async function consumeChatQuota(
  redisClient: RedisClientType,
  route: keyof typeof CHAT_QUOTAS,
  userId: string,
  secret: string,
  now = Date.now(),
): Promise<number | null> {
  const hashedUser = createHash('sha256').update(`${secret}:${userId}`).digest('hex');

  for (const window of WINDOWS) {
    const bucket = Math.floor(now / 1000 / window.seconds);
    const key = `chatquota:${route}:${window.name}:${bucket}:${hashedUser}`;
    const count = await redisClient.incr(key);
    if (count === 1) await redisClient.expire(key, window.seconds + 10);
    if (count > CHAT_QUOTAS[route][window.limitKey]) {
      return (bucket + 1) * window.seconds - Math.floor(now / 1000);
    }
  }
  return null;
}

/**
 * Rejects the request with 429 once the signed-in user is over the route's quota.
 */
export async function enforceChatQuota(
  event: H3Event,
  route: keyof typeof CHAT_QUOTAS,
): Promise<void> {
  const config = useRuntimeConfig();
  const user = event.context.user as { sub?: string; email?: string } | undefined;
  const userId = user?.sub || user?.email;
  if (!userId) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }
  if (!config.redisUrl) return;

  const rateLimiterConfig = config.rateLimiter as RateLimiterConfig;
  let retryAfter: number | null;
  try {
    const redisClient = await getRedisClient(
      config.redisUrl,
      rateLimiterConfig.redisDatabase,
      true,
    );
    retryAfter = await consumeChatQuota(redisClient, route, userId, rateLimiterConfig.secret);
  } catch (error) {
    // Same as the rate limiter: a Redis outage must not take the copilot down.
    console.error('Chat quota error:', error);
    return;
  }

  if (retryAfter !== null) {
    setResponseHeader(event, 'Retry-After', String(retryAfter));
    throw createError({
      statusCode: 429,
      statusMessage: 'Too Many Requests',
      message: `Copilot request limit reached. Please wait ${retryAfter} seconds before trying again.`,
    });
  }
}
