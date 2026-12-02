// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// @vitest-environment node
import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import type { RedisClientType } from '@redis/client';
import type { H3Event } from 'h3';
import { describe, it, expect, vi } from 'vitest';

import {
  addChatTokens,
  CHAT_QUOTAS,
  ChatTokenBudgetError,
  consumeChatQuota,
  enforceChatQuota,
  enforceChatTokenBudget,
  getChatTokensUsed,
  hashChatUser,
} from './chat-quota';

const { mockGetRedisClient } = vi.hoisted(() => ({ mockGetRedisClient: vi.fn() }));
vi.mock('./redis-client', () => ({ getRedisClient: mockGetRedisClient }));
const config = {
  redisUrl: 'redis://test',
  rateLimiter: { secret: 's', redisDatabase: 0 },
  chatDailyTokenBudget: 1000,
};
mockNuxtImport('useRuntimeConfig', () => () => config);
global.createError = vi.fn((error) => error) as unknown as typeof createError;
const mockSetResponseHeader = vi.fn();
global.setResponseHeader = mockSetResponseHeader as unknown as typeof setResponseHeader;

function fakeRedis() {
  const counts = new Map<string, number>();
  const client = {
    isReady: true,
    multi: () => {
      let key = '';
      let by = 1;
      const tx = {
        incr: (k: string) => ((key = k), (by = 1), tx),
        incrBy: (k: string, n: number) => ((key = k), (by = n), tx),
        expire: () => tx,
        exec: async () => {
          const next = (counts.get(key) ?? 0) + by;
          counts.set(key, next);
          return [next, 1];
        },
      };
      return tx;
    },
    get: async (k: string) => (counts.has(k) ? String(counts.get(k)) : null),
  };
  return { client: client as unknown as RedisClientType, counts };
}

const NOW = Date.UTC(2026, 11, 1, 12, 0, 30);

describe('consumeChatQuota', () => {
  it('allows requests up to the per-minute limit, then asks to wait for the next minute', async () => {
    const { client } = fakeRedis();
    const limit = CHAT_QUOTAS.stream.perMinute;
    for (let i = 0; i < limit; i++) {
      expect(await consumeChatQuota(client, 'stream', 'user-1', 's', NOW)).toBeNull();
    }
    expect(await consumeChatQuota(client, 'stream', 'user-1', 's', NOW)).toBe(30);
  });

  it('counts per user, so another account is unaffected', async () => {
    const { client } = fakeRedis();
    for (let i = 0; i <= CHAT_QUOTAS.stream.perMinute; i++) {
      await consumeChatQuota(client, 'stream', 'user-1', 's', NOW);
    }
    expect(await consumeChatQuota(client, 'stream', 'user-2', 's', NOW)).toBeNull();
  });

  it('enforces the daily limit across minutes', async () => {
    const { client } = fakeRedis();
    const { perDay } = CHAT_QUOTAS.chart;
    for (let i = 0; i < perDay; i++) {
      expect(await consumeChatQuota(client, 'chart', 'user-1', 's', NOW + i * 60_000)).toBeNull();
    }
    const retryAfter = await consumeChatQuota(
      client,
      'chart',
      'user-1',
      's',
      NOW + perDay * 60_000,
    );
    expect(retryAfter).toBeGreaterThan(0);
  });

  it('keeps stream and chart budgets separate and never stores the raw user id', async () => {
    const { client, counts } = fakeRedis();
    for (let i = 0; i <= CHAT_QUOTAS.stream.perMinute; i++) {
      await consumeChatQuota(client, 'stream', 'someone@example.org', 's', NOW);
    }
    expect(await consumeChatQuota(client, 'chart', 'someone@example.org', 's', NOW)).toBeNull();
    expect([...counts.keys()].some((k) => k.includes('someone@example.org'))).toBe(false);
  });
});

describe('enforceChatQuota when the quota cannot be checked', () => {
  const event = { context: { user: { sub: 'auth0|u' } } } as unknown as H3Event;

  it('rejects with 503 when Redis is down', async () => {
    mockGetRedisClient.mockRejectedValue(new Error('down'));
    await expect(enforceChatQuota(event, 'stream', { failClosed: true })).rejects.toMatchObject({
      statusCode: 503,
    });
    await expect(enforceChatQuota(event, 'chart', { failClosed: true })).rejects.toMatchObject({
      statusCode: 503,
    });
  });

  it('rejects with 503 when a counter write fails', async () => {
    mockGetRedisClient.mockResolvedValue({
      isReady: true,
      multi: () => {
        throw new Error('READONLY');
      },
    });
    await expect(enforceChatQuota(event, 'stream', { failClosed: true })).rejects.toMatchObject({
      statusCode: 503,
    });
  });

  it('rejects with 503 when Redis never becomes ready', async () => {
    vi.useFakeTimers();
    try {
      mockGetRedisClient.mockReturnValue(new Promise(() => {}));
      const check = expect(
        enforceChatQuota(event, 'stream', { failClosed: true }),
      ).rejects.toMatchObject({
        statusCode: 503,
      });
      await vi.advanceTimersByTimeAsync(3000);
      await check;
    } finally {
      vi.useRealTimers();
    }
  });

  it('rejects with 503 at once when the cached client is not ready', async () => {
    mockGetRedisClient.mockResolvedValue({ isReady: false });
    await expect(enforceChatQuota(event, 'stream', { failClosed: true })).rejects.toMatchObject({
      statusCode: 503,
    });
    expect(mockGetRedisClient).toHaveBeenLastCalledWith('redis://test', 0, false);
  });

  it('rejects with 503 outside dev when no Redis URL is configured', async () => {
    config.redisUrl = '';
    try {
      await expect(enforceChatQuota(event, 'stream', { failClosed: true })).rejects.toMatchObject({
        statusCode: 503,
      });
      expect(mockGetRedisClient).not.toHaveBeenCalledWith('', expect.anything(), true);
    } finally {
      config.redisUrl = 'redis://test';
    }
  });
});

describe('enforceChatQuota without failClosed', () => {
  const event = { context: { user: { sub: 'auth0|u' } } } as unknown as H3Event;

  it('lets the request through when Redis is down', async () => {
    mockGetRedisClient.mockRejectedValue(new Error('down'));
    await expect(enforceChatQuota(event, 'collectionWrite')).resolves.toBeUndefined();
  });
});

describe('daily token counters', () => {
  it('adds tokens per user and day, keyed on the hashed user', async () => {
    const { client, counts } = fakeRedis();
    const user = hashChatUser('s', 'someone@example.org');

    expect(await addChatTokens(client, user, 300, NOW)).toBe(300);
    expect(await addChatTokens(client, user, 200, NOW)).toBe(500);
    expect(await getChatTokensUsed(client, user, NOW)).toBe(500);
    expect(await getChatTokensUsed(client, hashChatUser('s', 'other'), NOW)).toBe(0);
    expect(await getChatTokensUsed(client, user, NOW + 86_400_000)).toBe(0);
    expect([...counts.keys()].some((k) => k.includes('someone@example.org'))).toBe(false);
  });
});

describe('enforceChatTokenBudget', () => {
  const event = { context: { user: { sub: 'auth0|u' } } } as unknown as H3Event;
  const user = hashChatUser('s', 'auth0|u');

  it('records input + output tokens and stops once the budget is spent', async () => {
    const { client } = fakeRedis();
    mockGetRedisClient.mockResolvedValue(client);

    const record = await enforceChatTokenBudget(event);
    await record({ inputTokens: 400, outputTokens: 100 });
    expect(await getChatTokensUsed(client, user)).toBe(500);
    await expect(record({ inputTokens: 450, outputTokens: 50 })).rejects.toBeInstanceOf(
      ChatTokenBudgetError,
    );
  });

  it('rejects new requests with 429 and Retry-After once the budget is used up', async () => {
    const { client } = fakeRedis();
    mockGetRedisClient.mockResolvedValue(client);
    await addChatTokens(client, user, 1000);

    await expect(enforceChatTokenBudget(event)).rejects.toMatchObject({ statusCode: 429 });
    expect(mockSetResponseHeader).toHaveBeenCalledWith(event, 'Retry-After', expect.any(String));
  });

  it('rejects with 503 when Redis is down', async () => {
    mockGetRedisClient.mockRejectedValue(new Error('down'));
    await expect(enforceChatTokenBudget(event)).rejects.toMatchObject({ statusCode: 503 });
  });

  it('reports a failed token write as 503, not a generic error', async () => {
    const { client } = fakeRedis();
    mockGetRedisClient.mockResolvedValue(client);
    const record = await enforceChatTokenBudget(event);
    client.multi = () => {
      throw new Error('READONLY');
    };
    await expect(record({ inputTokens: 10, outputTokens: 5 })).rejects.toMatchObject({
      statusCode: 503,
    });
  });
});
