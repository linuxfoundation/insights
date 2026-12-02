// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import type { RedisClientType } from '@redis/client';
import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import {
  claimQuotaWith,
  claimWorkflowTrigger,
  claimWorkflowTriggerWith,
  REPORT_ISSUE_POLICY,
  MAX_TRIGGERS_GLOBAL,
  MAX_TRIGGERS_PER_USER,
} from './quota';
import { getRedisClient } from './redis-client';

// @ts-expect-error - stubbing the Nitro auto-import for unit tests
global.createError = vi.fn((error) => error);

vi.mock('./redis-client', () => ({ getRedisClient: vi.fn() }));

const runtimeConfig = vi.hoisted(() => ({
  redisUrl: 'redis://localhost:6379',
  rateLimiter: { redisDatabase: 1 },
}));
mockNuxtImport('useRuntimeConfig', (original) => () => ({ ...original(), ...runtimeConfig }));

const eventFor = (sub?: string) => ({ context: { user: sub ? { sub } : undefined } }) as H3Event;

function createRedisMock() {
  const store = new Map<string, number | string>();
  const ttls = new Map<string, number>();
  const redis = {
    set: vi.fn(async (key: string, value: string, opts: { NX?: boolean; EX?: number }) => {
      if (opts?.NX && store.has(key)) return null;
      store.set(key, value);
      if (opts?.EX) ttls.set(key, opts.EX);
      return 'OK';
    }),
    incr: vi.fn(async (key: string) => {
      const next = Number(store.get(key) ?? 0) + 1;
      store.set(key, next);
      return next;
    }),
    ttl: vi.fn(async (key: string) => (store.has(key) ? (ttls.get(key) ?? -1) : -2)),
    expire: vi.fn(async (key: string, seconds: number) => {
      ttls.set(key, seconds);
      return 1;
    }),
    decr: vi.fn(async (key: string) => {
      const next = Number(store.get(key) ?? 0) - 1;
      store.set(key, next);
      return next;
    }),
    del: vi.fn(async (key: string) => {
      ttls.delete(key);
      return store.delete(key) ? 1 : 0;
    }),
  };
  return { redis: redis as unknown as RedisClientType, store, ttls };
}

describe('claimWorkflowTriggerWith', () => {
  let redis: RedisClientType;
  let store: Map<string, number | string>;
  let ttls: Map<string, number>;

  beforeEach(() => {
    ({ redis, store, ttls } = createRedisMock());
  });

  it('allows the first trigger and gives every key a TTL', async () => {
    await claimWorkflowTriggerWith(redis, 'user-1', 'repo-a');
    for (const key of store.keys()) {
      expect(ttls.get(key)).toBeGreaterThan(0);
    }
  });

  it('refuses a second trigger for the same target from any user', async () => {
    await claimWorkflowTriggerWith(redis, 'user-1', 'repo-a');
    await expect(claimWorkflowTriggerWith(redis, 'user-2', 'repo-a')).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(store.get('workflow-trigger:user:user-2')).toBeUndefined();
  });

  it('frees the target and refunds both counters when the caller releases it', async () => {
    const release = await claimWorkflowTriggerWith(redis, 'user-1', 'repo-a');
    await release();
    expect(store.get('workflow-trigger:user:user-1')).toBe(0);
    expect(store.get('workflow-trigger:global')).toBe(0);
    await expect(claimWorkflowTriggerWith(redis, 'user-1', 'repo-a')).resolves.toBeTypeOf(
      'function',
    );
  });

  it('caps triggers per user across targets without claiming the refused target', async () => {
    for (let i = 0; i < MAX_TRIGGERS_PER_USER; i++) {
      await claimWorkflowTriggerWith(redis, 'user-1', `repo-${i}`);
    }
    await expect(claimWorkflowTriggerWith(redis, 'user-1', 'repo-new')).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(store.has('workflow-trigger:target:repo-new')).toBe(false);
  });

  it('releases the target when a counter update fails', async () => {
    vi.mocked(redis.incr).mockRejectedValueOnce(new Error('READONLY'));
    await expect(claimWorkflowTriggerWith(redis, 'user-1', 'repo-a')).rejects.toThrow('READONLY');
    expect(store.has('workflow-trigger:target:repo-a')).toBe(false);
  });

  it('caps triggers globally across users', async () => {
    store.set('workflow-trigger:global', MAX_TRIGGERS_GLOBAL);
    ttls.set('workflow-trigger:global', 100);
    await expect(claimWorkflowTriggerWith(redis, 'user-9', 'repo-z')).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(store.has('workflow-trigger:target:repo-z')).toBe(false);
    expect(store.get('workflow-trigger:user:user-9')).toBe(0);
  });

  it('repairs a counter that lost its TTL', async () => {
    store.set('workflow-trigger:global', 5);
    await claimWorkflowTriggerWith(redis, 'user-1', 'repo-a');
    expect(ttls.get('workflow-trigger:global')).toBeGreaterThan(0);
  });
});

describe('claimWorkflowTrigger', () => {
  beforeEach(() => {
    runtimeConfig.redisUrl = 'redis://localhost:6379';
    vi.mocked(getRedisClient).mockReset();
  });

  it('skips the check when Redis is not configured', async () => {
    runtimeConfig.redisUrl = '';
    const release = await claimWorkflowTrigger(eventFor(), 'repo-a');
    await expect(release()).resolves.toBeUndefined();
    expect(getRedisClient).not.toHaveBeenCalled();
  });

  it('returns 401 without a session subject', async () => {
    await expect(claimWorkflowTrigger(eventFor(), 'repo-a')).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('returns 503 when Redis cannot be reached', async () => {
    vi.mocked(getRedisClient).mockRejectedValue(new Error('ECONNREFUSED'));
    await expect(claimWorkflowTrigger(eventFor('user-1'), 'repo-a')).rejects.toMatchObject({
      statusCode: 503,
    });
  });

  it('returns 503 when a Redis command fails and keeps quota 429s', async () => {
    const { redis } = createRedisMock();
    vi.mocked(getRedisClient).mockResolvedValue(redis);
    await claimWorkflowTrigger(eventFor('user-1'), 'repo-a');
    await expect(claimWorkflowTrigger(eventFor('user-2'), 'repo-a')).rejects.toMatchObject({
      statusCode: 429,
    });

    vi.mocked(redis.set).mockRejectedValueOnce(new Error('READONLY'));
    await expect(claimWorkflowTrigger(eventFor('user-1'), 'repo-b')).rejects.toMatchObject({
      statusCode: 503,
    });
  });
});

describe('claimQuotaWith for report issues', () => {
  let redis: RedisClientType;
  let store: Map<string, number | string>;

  beforeEach(() => {
    ({ redis, store } = createRedisMock());
  });

  it('caps one user across both report routes, whatever address they use', async () => {
    for (let i = 0; i < REPORT_ISSUE_POLICY.maxPerUser; i++) {
      await claimQuotaWith(redis, REPORT_ISSUE_POLICY, 'user-1', []);
    }
    await expect(claimQuotaWith(redis, REPORT_ISSUE_POLICY, 'user-1', [])).rejects.toMatchObject({
      statusCode: 429,
    });
    await expect(claimQuotaWith(redis, REPORT_ISSUE_POLICY, 'user-2', [])).resolves.toBeTypeOf(
      'function',
    );
  });

  it('caps report issues globally across users', async () => {
    for (let i = 0; i < REPORT_ISSUE_POLICY.maxGlobal; i++) {
      await claimQuotaWith(redis, REPORT_ISSUE_POLICY, `user-${i}`, []);
    }
    await expect(claimQuotaWith(redis, REPORT_ISSUE_POLICY, 'user-new', [])).rejects.toMatchObject({
      statusCode: 429,
    });
  });

  it('refuses a repeated correction and frees the first target when a later one is taken', async () => {
    await claimQuotaWith(redis, REPORT_ISSUE_POLICY, 'user-1', ['p:user:1', 'p:url:a']);

    await expect(
      claimQuotaWith(redis, REPORT_ISSUE_POLICY, 'user-2', ['p:user:2', 'p:url:a']),
    ).rejects.toMatchObject({ statusCode: 429 });
    expect(store.has('report-issue:target:p:user:2')).toBe(false);
    expect(store.get('report-issue:user:user-2')).toBeUndefined();
  });
});
