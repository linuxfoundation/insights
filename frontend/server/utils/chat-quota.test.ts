// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// @vitest-environment node
import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import type { RedisClientType } from '@redis/client';
import type { H3Event } from 'h3';
import { describe, it, expect, vi } from 'vitest';

import { CHAT_QUOTAS, consumeChatQuota, enforceChatQuota } from './chat-quota';

const { mockGetRedisClient } = vi.hoisted(() => ({ mockGetRedisClient: vi.fn() }));
vi.mock('./redis-client', () => ({ getRedisClient: mockGetRedisClient }));
mockNuxtImport('useRuntimeConfig', () => () => ({
  redisUrl: 'redis://test',
  rateLimiter: { secret: 's', redisDatabase: 0 },
}));
global.createError = vi.fn((error) => error) as unknown as typeof createError;

function fakeRedis() {
  const counts = new Map<string, number>();
  const client = {
    multi: () => {
      let key = '';
      const tx = {
        incr: (k: string) => ((key = k), tx),
        expire: () => tx,
        exec: async () => {
          const next = (counts.get(key) ?? 0) + 1;
          counts.set(key, next);
          return [next, 1];
        },
      };
      return tx;
    },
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

describe('enforceChatQuota when Redis is down', () => {
  const event = { context: { user: { sub: 'auth0|u' } } } as unknown as H3Event;

  it('lets the request through by default', async () => {
    mockGetRedisClient.mockRejectedValue(new Error('down'));
    await expect(enforceChatQuota(event, 'stream')).resolves.toBeUndefined();
  });

  it('rejects with 503 when the caller asks to fail closed', async () => {
    mockGetRedisClient.mockRejectedValue(new Error('down'));
    await expect(enforceChatQuota(event, 'moderation', { failClosed: true })).rejects.toMatchObject(
      { statusCode: 503 },
    );
  });
});
