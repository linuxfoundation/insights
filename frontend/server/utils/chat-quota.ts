// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';

import type { RedisClientType } from '@redis/client';
import type { H3Event } from 'h3';

import type { ChatUsageRecorder } from '~~/lib/chat/types';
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

const DAY_SECONDS = 86400;
const REDIS_WAIT_MS = 3000;

// A Redis that never becomes ready must still end in a 503, not a hung request.
async function withRedisDeadline<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Redis did not answer in time')), REDIS_WAIT_MS);
  });
  try {
    return await Promise.race([promise, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export function hashChatUser(secret: string, userId: string): string {
  return createHash('sha256').update(`${secret}:${userId}`).digest('hex');
}

// Counts a request against the hashed user's fixed-window quota; returns seconds to wait when over.
export async function consumeChatQuota(
  redisClient: RedisClientType,
  route: keyof typeof CHAT_QUOTAS,
  userId: string,
  secret: string,
  now = Date.now(),
): Promise<number | null> {
  const hashedUser = hashChatUser(secret, userId);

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

function chatTokenKey(hashedUser: string, now: number): string {
  return `chattokens:day:${Math.floor(now / 1000 / DAY_SECONDS)}:${hashedUser}`;
}

function secondsUntilNextDay(now: number): number {
  return DAY_SECONDS - (Math.floor(now / 1000) % DAY_SECONDS);
}

export async function getChatTokensUsed(
  redisClient: RedisClientType,
  hashedUser: string,
  now = Date.now(),
): Promise<number> {
  return Number((await redisClient.get(chatTokenKey(hashedUser, now))) ?? 0);
}

// Adds tokens to the user's daily total and returns the new total.
export async function addChatTokens(
  redisClient: RedisClientType,
  hashedUser: string,
  tokens: number,
  now = Date.now(),
): Promise<number> {
  const key = chatTokenKey(hashedUser, now);
  const [total] = (await redisClient
    .multi()
    .incrBy(key, tokens)
    .expire(key, DAY_SECONDS + 10)
    .exec()) as unknown as [number, unknown];
  return total;
}

interface ChatQuotaStore {
  redisClient: RedisClientType;
  userId: string;
  hashedUser: string;
  secret: string;
}

// Resolves the signed-in user and Redis; null means skip the check (fail open, or local dev).
async function openChatQuotaStore(
  event: H3Event,
  failClosed: boolean,
): Promise<ChatQuotaStore | null> {
  const config = useRuntimeConfig();
  const user = event.context.user as { sub?: string; email?: string } | undefined;
  const userId = user?.sub || user?.email;
  if (!userId) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }
  if (!config.redisUrl && (import.meta.dev || !failClosed)) return null;

  const rateLimiterConfig = config.rateLimiter as RateLimiterConfig;
  try {
    if (!config.redisUrl) throw new Error('redisUrl is not configured');
    // No ready wait: an unready client fails fast instead of queueing listeners and commands.
    const redisClient = await withRedisDeadline(
      getRedisClient(config.redisUrl, rateLimiterConfig.redisDatabase, false),
    );
    if (!redisClient.isReady) throw new Error('Redis is not ready');
    return {
      redisClient,
      userId,
      hashedUser: hashChatUser(rateLimiterConfig.secret, userId),
      secret: rateLimiterConfig.secret,
    };
  } catch (error) {
    console.error('Chat quota error:', error);
    if (!failClosed) return null;
    throw quotaUnavailable();
  }
}

function quotaUnavailable() {
  return createError({ statusCode: 503, statusMessage: 'Request limit check is unavailable' });
}

// Rejects with 429 once the user is over the route's quota; with failClosed, 503 when Redis can't say.
export async function enforceChatQuota(
  event: H3Event,
  route: keyof typeof CHAT_QUOTAS,
  { limitMessage = 'Copilot request limit reached.', failClosed = false } = {},
): Promise<void> {
  const store = await openChatQuotaStore(event, failClosed);
  if (!store) return;

  let retryAfter: number | null;
  try {
    retryAfter = await withRedisDeadline(
      consumeChatQuota(store.redisClient, route, store.userId, store.secret),
    );
  } catch (error) {
    console.error('Chat quota error:', error);
    if (!failClosed) return;
    throw quotaUnavailable();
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

export class ChatTokenBudgetError extends Error {
  constructor() {
    super('Daily Copilot token budget reached. Please try again tomorrow.');
    this.name = 'ChatTokenBudgetError';
  }
}

// Rejects with 429 when the user's daily token budget is spent; returns a recorder for model usage.
export async function enforceChatTokenBudget(event: H3Event): Promise<ChatUsageRecorder> {
  const store = await openChatQuotaStore(event, true);
  if (!store) return async () => {};

  const budget = Number(useRuntimeConfig().chatDailyTokenBudget);
  let used: number;
  try {
    used = await withRedisDeadline(getChatTokensUsed(store.redisClient, store.hashedUser));
  } catch (error) {
    console.error('Chat token budget error:', error);
    throw quotaUnavailable();
  }

  if (used >= budget) {
    setResponseHeader(event, 'Retry-After', String(secondsUntilNextDay(Date.now())));
    throw createError({
      statusCode: 429,
      statusMessage: 'Too Many Requests',
      message: new ChatTokenBudgetError().message,
    });
  }

  return async (usage) => {
    const tokens = (usage?.inputTokens ?? 0) + (usage?.outputTokens ?? 0);
    if (tokens <= 0) return;
    let total: number;
    try {
      total = await withRedisDeadline(addChatTokens(store.redisClient, store.hashedUser, tokens));
    } catch (error) {
      console.error('Chat token budget error:', error);
      throw quotaUnavailable();
    }
    if (total >= budget) throw new ChatTokenBudgetError();
  };
}
