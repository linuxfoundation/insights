// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { RedisClientType } from '@redis/client';
import type { H3Event } from 'h3';

import type { RateLimiterConfig } from '~~/server/types/rate-limiter';
import type { DecodedOidcToken } from '~~/types/auth/auth-jwt.types';

import { getRedisClient } from './redis-client';

export interface QuotaPolicy {
  // Redis key prefix; also tells one policy's counters from another's.
  name: string;
  windowSeconds: number;
  targetCooldownSeconds: number;
  maxPerUser: number;
  maxGlobal: number;
  messages: { target: string; user: string; global: string };
}

export const TARGET_COOLDOWN_SECONDS = 3600;
export const MAX_TRIGGERS_PER_USER = 10;
export const MAX_TRIGGERS_GLOBAL = 100;

export const WORKFLOW_TRIGGER_POLICY: QuotaPolicy = {
  name: 'workflow-trigger',
  windowSeconds: 3600,
  targetCooldownSeconds: TARGET_COOLDOWN_SECONDS,
  maxPerUser: MAX_TRIGGERS_PER_USER,
  maxGlobal: MAX_TRIGGERS_GLOBAL,
  messages: {
    target: 'An update was requested recently. Please try again later.',
    user: 'You have requested too many updates. Please try again later.',
    global: 'Too many updates are running. Please try again later.',
  },
};

// Shared by both report routes: each accepted request opens a public and an internal GitHub issue.
export const REPORT_ISSUE_POLICY: QuotaPolicy = {
  name: 'report-issue',
  windowSeconds: 3600,
  targetCooldownSeconds: 86400,
  maxPerUser: 5,
  maxGlobal: 30,
  messages: {
    target: 'This correction was already requested. Please wait for the team to review it.',
    user: 'You have sent too many reports. Please try again later.',
    global: 'Too many reports were sent recently. Please try again later.',
  },
};

const tooMany = (statusMessage: string) => createError({ statusCode: 429, statusMessage });

async function incrementWindow(
  redis: RedisClientType,
  key: string,
  windowSeconds: number,
): Promise<number> {
  const count = await redis.incr(key);
  // A counter left without a TTL would block forever, so repair it whenever one is found.
  if (count === 1 || (await redis.ttl(key)) === -1) {
    await redis.expire(key, windowSeconds);
  }
  return count;
}

/**
 * Claims each target plus one per-user and one global slot, and returns a release function that
 * undoes the claim when the guarded action does not happen.
 */
export async function claimQuotaWith(
  redis: RedisClientType,
  policy: QuotaPolicy,
  userId: string,
  targets: string[],
): Promise<() => Promise<void>> {
  const claimed: string[] = [];
  const counted: string[] = [];
  const release = async () => {
    try {
      await Promise.all([
        ...claimed.map((key) => redis.del(key)),
        ...counted.map((key) => redis.decr(key)),
      ]);
    } catch (error) {
      console.error(`Failed to release ${policy.name} claim:`, error);
    }
  };

  const limits: [string, number, string][] = [
    [`${policy.name}:user:${userId}`, policy.maxPerUser, policy.messages.user],
    [`${policy.name}:global`, policy.maxGlobal, policy.messages.global],
  ];
  try {
    for (const target of targets) {
      const targetKey = `${policy.name}:target:${target}`;
      const ok = await redis.set(targetKey, userId, {
        NX: true,
        EX: policy.targetCooldownSeconds,
      });
      if (!ok) {
        throw tooMany(policy.messages.target);
      }
      claimed.push(targetKey);
    }
    for (const [key, max, message] of limits) {
      const count = await incrementWindow(redis, key, policy.windowSeconds);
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
 * Enforces a quota policy for the signed-in user before an expensive action. Fails closed when
 * Redis is configured but unreachable, and is skipped when Redis is not configured (local dev).
 */
export async function claimQuota(
  event: H3Event,
  policy: QuotaPolicy,
  targets: string[],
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
    return await claimQuotaWith(redis, policy, user.sub, targets);
  } catch (error) {
    if (error && typeof error === 'object' && 'statusCode' in error) {
      throw error;
    }
    console.error(`${policy.name} quota unavailable:`, error);
    throw createError({ statusCode: 503, statusMessage: 'Service temporarily unavailable' });
  }
}

export const claimWorkflowTriggerWith = (redis: RedisClientType, userId: string, target: string) =>
  claimQuotaWith(redis, WORKFLOW_TRIGGER_POLICY, userId, [target]);

export const claimWorkflowTrigger = (event: H3Event, target: string) =>
  claimQuota(event, WORKFLOW_TRIGGER_POLICY, [target]);
