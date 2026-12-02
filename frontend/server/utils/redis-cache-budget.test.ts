// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { Driver } from 'unstorage';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { MAX_CACHE_ENTRY_BYTES, withCacheBudget } from './redis-cache-budget';

let usedMemory = 0;
let clock = 0;
const info = vi.fn(async () => `# Memory\r\nused_memory:${usedMemory}\r\nused_memory_human:1M\r\n`);
const setItem = vi.fn();
const driver = { name: 'redis', setItem, getInstance: () => ({ info }) } as unknown as Driver;

const budgeted = () =>
  withCacheBudget(driver, {
    maxUsedBytes: 1000,
    isCacheKey: (key) => key.startsWith('nitro:'),
    now: () => clock,
  });

describe('withCacheBudget', () => {
  beforeEach(() => {
    usedMemory = 0;
    clock = 0;
    info.mockClear();
    setItem.mockClear();
  });

  it('writes cache entries while redis is under budget', async () => {
    await budgeted().setItem!('nitro:routes:a', 'body', {});

    expect(setItem).toHaveBeenCalledWith('nitro:routes:a', 'body', {});
  });

  it('skips cache entries once redis is over budget, but still writes security keys', async () => {
    usedMemory = 5000;
    const storage = budgeted();

    await storage.setItem!('nitro:routes:a', 'body', {});
    await storage.setItem!('auth:revoked:sub', '1', { ttl: 60 });

    expect(setItem).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledWith('auth:revoked:sub', '1', { ttl: 60 });
  });

  it('skips an entry larger than the per-entry ceiling', async () => {
    await budgeted().setItem!('nitro:routes:a', 'x'.repeat(MAX_CACHE_ENTRY_BYTES + 1), {});

    expect(setItem).not.toHaveBeenCalled();
  });

  it('checks redis memory at most once per interval', async () => {
    const storage = budgeted();
    await Promise.all([1, 2, 3].map((i) => storage.setItem!(`nitro:routes:${i}`, 'b', {})));
    usedMemory = 5000;
    await storage.setItem!('nitro:routes:4', 'b', {});

    expect(info).toHaveBeenCalledTimes(1);
    expect(setItem).toHaveBeenCalledTimes(4);

    clock = 10_000;
    await storage.setItem!('nitro:routes:5', 'b', {});
    expect(info).toHaveBeenCalledTimes(2);
    expect(setItem).toHaveBeenCalledTimes(4);
  });

  it('skips cache writes when redis memory cannot be read', async () => {
    info.mockRejectedValueOnce(new Error('down'));

    await budgeted().setItem!('nitro:routes:a', 'body', {});

    expect(setItem).not.toHaveBeenCalled();
  });
});
