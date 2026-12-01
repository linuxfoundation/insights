// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { RedisClientType } from '@redis/client';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import {
  claimWorkflowTriggerWith,
  MAX_TRIGGERS_GLOBAL,
  MAX_TRIGGERS_PER_USER,
} from './workflow-trigger-quota';

// @ts-expect-error - stubbing the Nitro auto-import for unit tests
global.createError = vi.fn((error) => error);

function createRedisMock() {
  const store = new Map<string, number | string>();
  const redis = {
    set: vi.fn(async (key: string, value: number | string, opts: { NX?: boolean }) => {
      if (opts?.NX && store.has(key)) return null;
      store.set(key, value);
      return 'OK';
    }),
    incr: vi.fn(async (key: string) => {
      const next = Number(store.get(key) ?? 0) + 1;
      store.set(key, next);
      return next;
    }),
  };
  return { redis: redis as unknown as RedisClientType, store };
}

describe('claimWorkflowTriggerWith', () => {
  let redis: RedisClientType;
  let store: Map<string, number | string>;

  beforeEach(() => {
    ({ redis, store } = createRedisMock());
  });

  it('allows the first trigger for a target and sets TTLs on every key', async () => {
    await expect(claimWorkflowTriggerWith(redis, 'user-1', 'repo-a')).resolves.toBeUndefined();
    for (const call of vi.mocked(redis.set).mock.calls) {
      expect(call[2]).toMatchObject({ NX: true, EX: expect.any(Number) });
    }
  });

  it('refuses a second trigger for the same target from any user', async () => {
    await claimWorkflowTriggerWith(redis, 'user-1', 'repo-a');
    await expect(claimWorkflowTriggerWith(redis, 'user-2', 'repo-a')).rejects.toMatchObject({
      statusCode: 429,
    });
  });

  it('caps triggers per user across different targets', async () => {
    for (let i = 0; i < MAX_TRIGGERS_PER_USER; i++) {
      await claimWorkflowTriggerWith(redis, 'user-1', `repo-${i}`);
    }
    await expect(claimWorkflowTriggerWith(redis, 'user-1', 'repo-new')).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(store.has('workflow-trigger:target:repo-new')).toBe(false);
  });

  it('caps triggers globally across users', async () => {
    store.set('workflow-trigger:global', MAX_TRIGGERS_GLOBAL);
    await expect(claimWorkflowTriggerWith(redis, 'user-9', 'repo-z')).rejects.toMatchObject({
      statusCode: 429,
    });
  });
});
