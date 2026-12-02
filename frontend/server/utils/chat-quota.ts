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
  moderation: { perMinute: 10, perDay: 100 },
  collectionWrite: { perMinute: 20, perDay: 300 },
} satisfies Record<string, ChatQuota>;

export const COLLECTION_WRITE_LIMIT = 'Collection change limit reached.';

const WINDOWS = [
  { name: 'minute', seconds: 60, limitKey: 'perMinute' },
  { name: 'day', seconds: 86400, limitKey: 'perDay' },
] as const;

// Counts a request against the hashed user's fixed-window quota; returns seconds to wait when over.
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
    const [count] = (await redisClient
      .multi()
      .incr(key)
      .expire(key, window.seconds + 10)
      .exec()) as unknown as [number, unknown];
    if (count > CHAT_QUOTAS[route][window.limitKey]) {
      return (bucket + 1) * window.seconds - Math.floor(now / 1000);
    }
  }
  return null;
}

// Rejects the request with 429 once the signed-in user is over the route's quota.
export async function enforceChatQuota(
  event: H3Event,
  route: keyof typeof CHAT_QUOTAS,
  { limitMessage = 'Copilot request limit reached.', failClosed = false } = {},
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
    if (failClosed) {
      throw createError({ statusCode: 503, statusMessage: 'Request limit check is unavailable' });
    }
    return;
  }

  if (retryAfter !== null) {
    setResponseHeader(event, 'Retry-After', String(retryAfter));
    throw createError({
      statusCode: 429,
      statusMessage: 'Too Many Requests',
      message: `${limitMessage} Please wait ${retryAfter} seconds before trying again.`,
    });
  }
}
