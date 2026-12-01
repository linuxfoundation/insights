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
  await redis.set(key, 0, { NX: true, EX: WINDOW_SECONDS });
  return redis.incr(key);
}

export async function claimWorkflowTriggerWith(
  redis: RedisClientType,
  userId: string,
  target: string,
): Promise<void> {
  if ((await incrementWindow(redis, `workflow-trigger:user:${userId}`)) > MAX_TRIGGERS_PER_USER) {
    throw tooMany('Too many updates requested. Please try again later.');
  }
  if ((await incrementWindow(redis, 'workflow-trigger:global')) > MAX_TRIGGERS_GLOBAL) {
    throw tooMany('Too many updates are running. Please try again later.');
  }
  const claimed = await redis.set(`workflow-trigger:target:${target}`, userId, {
    NX: true,
    EX: TARGET_COOLDOWN_SECONDS,
  });
  if (!claimed) {
    throw tooMany('An update was requested recently. Please try again later.');
  }
}

/**
 * Enforces per-user, global and per-target limits before starting an on-demand workflow.
 * Fails closed when Redis is configured but unreachable.
 */
export async function claimWorkflowTrigger(event: H3Event, target: string): Promise<void> {
  const config = useRuntimeConfig();
  if (!config.redisUrl) {
    return;
  }

  const user = event.context.user as DecodedOidcToken | undefined;
  if (!user?.sub) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }

  let redis: RedisClientType;
  try {
    const { redisDatabase } = config.rateLimiter as RateLimiterConfig;
    redis = await getRedisClient(config.redisUrl, redisDatabase, true);
  } catch (error) {
    console.error('Workflow trigger quota unavailable:', error);
    throw createError({ statusCode: 503, statusMessage: 'Service temporarily unavailable' });
  }

  await claimWorkflowTriggerWith(redis, user.sub, target);
}
