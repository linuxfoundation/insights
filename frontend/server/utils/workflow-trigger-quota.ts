// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { RedisClientType } from '@redis/client';
import type { H3Event } from 'h3';

import type { RateLimiterConfig } from '~~/server/types/rate-limiter';
import type { DecodedOidcToken } from '~~/types/auth/auth-jwt.types';

import { getRedisClient } from './redis-client';

const WINDOW_SECONDS = 3600;
export const TARGET_COOLDOWN_SECONDS = 3600;
export const MAX_TRIGGERS_PER_USER = 10;
export const MAX_TRIGGERS_GLOBAL = 100;

const tooMany = (statusMessage: string) => createError({ statusCode: 429, statusMessage });

async function incrementWindow(redis: RedisClientType, key: string): Promise<number> {
  const count = await redis.incr(key);
  // A counter left without a TTL would block forever, so repair it whenever one is found.
  if (count === 1 || (await redis.ttl(key)) === -1) {
    await redis.expire(key, WINDOW_SECONDS);
  }
  return count;
}

/**
 * Claims a trigger slot for the target and returns a release function that undoes the claim
 * when the workflow does not start.
 */
export async function claimWorkflowTriggerWith(
  redis: RedisClientType,
  userId: string,
  target: string,
): Promise<() => Promise<void>> {
  const targetKey = `workflow-trigger:target:${target}`;
  const claimed = await redis.set(targetKey, userId, { NX: true, EX: TARGET_COOLDOWN_SECONDS });
  if (!claimed) {
    throw tooMany('An update was requested recently. Please try again later.');
  }

  const counted: string[] = [];
  const release = async () => {
    try {
      await Promise.all([redis.del(targetKey), ...counted.map((key) => redis.decr(key))]);
    } catch (error) {
      console.error('Failed to release workflow trigger claim:', error);
    }
  };

  const limits: [string, number, string][] = [
    [
      `workflow-trigger:user:${userId}`,
      MAX_TRIGGERS_PER_USER,
      'You have requested too many updates. Please try again later.',
    ],
    [
      'workflow-trigger:global',
      MAX_TRIGGERS_GLOBAL,
      'Too many updates are running. Please try again later.',
    ],
  ];
  try {
    for (const [key, max, message] of limits) {
      const count = await incrementWindow(redis, key);
      counted.push(key);
      if (count > max) {
        throw tooMany(message);
      }
    }
  } catch (error) {
    await release();
    throw error;
  }
  return release;
}

/**
 * Enforces per-target, per-user and global limits before starting an on-demand workflow.
 * Skipped when Redis is not configured (local development).
 */
export async function claimWorkflowTrigger(
  event: H3Event,
  target: string,
): Promise<() => Promise<void>> {
  const config = useRuntimeConfig();
  if (!config.redisUrl) {
    return async () => {};
  }

  const user = event.context.user as DecodedOidcToken | undefined;
  if (!user?.sub) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }

  try {
    const { redisDatabase } = config.rateLimiter as RateLimiterConfig;
    const redis = await getRedisClient(config.redisUrl, redisDatabase, true);
    return await claimWorkflowTriggerWith(redis, user.sub, target);
  } catch (error) {
    if (error && typeof error === 'object' && 'statusCode' in error) {
      throw error;
    }
    console.error('Workflow trigger quota unavailable:', error);
    throw createError({ statusCode: 503, statusMessage: 'Service temporarily unavailable' });
  }
}
