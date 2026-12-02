// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { Driver } from 'unstorage';

// Fits the largest route-cached response, the multi-MB projects sitemap source.
export const MAX_CACHE_ENTRY_BYTES = 8 * 1024 ** 2;
const MEMORY_CHECK_INTERVAL_MS = 10_000;
export const DEFAULT_REDIS_CACHE_MAX_BYTES = 8 * 1024 ** 3;

interface RedisInfo {
  info(section: string): Promise<string>;
}

interface CacheBudget {
  maxUsedBytes: number;
  // Keys this budget gates; anything else (auth:*, ratelimit, semaphores) always writes.
  isCacheKey: (key: string) => boolean;
  now?: () => number;
}

// Skips cache writes that are too big or would land while Redis holds more than maxUsedBytes.
export function withCacheBudget(driver: Driver, budget: CacheBudget): Driver {
  const setItem = driver.setItem!;
  const redis = () => driver.getInstance!() as RedisInfo;
  const now = budget.now ?? Date.now;
  let checkedAt = -Infinity;
  let pending: Promise<boolean> | undefined;
  let hasRoom = false;

  const memoryHasRoom = (): Promise<boolean> => {
    if (now() - checkedAt < MEMORY_CHECK_INTERVAL_MS) return Promise.resolve(hasRoom);
    pending ??= redis()
      .info('memory')
      .then((info) => Number(/^used_memory:(\d+)/m.exec(info)?.[1]) < budget.maxUsedBytes)
      .catch(() => false)
      .then((room) => {
        hasRoom = room;
        checkedAt = now();
        pending = undefined;
        return room;
      });
    return pending;
  };

  return {
    ...driver,
    async setItem(key, value, options) {
      if (budget.isCacheKey(key)) {
        if (Buffer.byteLength(value) > MAX_CACHE_ENTRY_BYTES) return;
        // Over budget, refreshes of existing entries still land so stale-while-revalidate keeps working.
        if (!(await memoryHasRoom()) && !(await driver.hasItem(key, {}))) return;
      }
      return setItem(key, value, options);
    },
  };
}
