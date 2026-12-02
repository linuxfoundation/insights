// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { createStorage, defineDriver } from 'unstorage';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { invalidateRouteCache } from './cache';

const KEYS = [
  'nitro:routes:_:apileaderboard.abc.json',
  'nitro:routes:_:apileaderboardco.def.json',
  'nitro:handlers:_:projectlistcache0f3a.json',
  'nitro:routes:_:index.ghi.json',
  'nitro:routes:_:apiproject.jkl.json',
  'auth:revoked_sub:auth0|leaderboardfan',
  'collection_bucket:apileaderboard',
];

// Redis glob subset used by the patterns: `*` and backslash escapes.
const globToRegExp = (pattern: string) =>
  new RegExp(
    `^${pattern.replace(/\\(.)|([.+^${}()|[\]])|\*/g, (m, escaped, special) =>
      escaped ? `\\${escaped}` : special ? `\\${special}` : '.*',
    )}$`,
  );

const scan = vi.fn();
const unlink = vi.fn();
const getKeys = vi.fn();
let instance: unknown;

// A real unstorage instance, mounted the way server/plugins/redis-storage.ts mounts Redis.
const storage = createStorage();
storage.mount(
  'redis',
  defineDriver(() => ({
    name: 'fake-redis',
    getInstance: () => instance,
    getKeys,
    hasItem: () => false,
    getItem: () => null,
  }))(),
);
vi.stubGlobal('useStorage', () => storage);
mockNuxtImport('useRuntimeConfig', (original) => () => ({ ...original(), redisUrl: 'redis://x' }));

beforeEach(() => {
  vi.clearAllMocks();
  // Two pages per pattern so the cursor loop is exercised.
  scan.mockImplementation(async (cursor: string, _m: string, pattern: string) => {
    const matched = KEYS.filter((key) => globToRegExp(pattern).test(key));
    return cursor === '0' ? ['7', matched.slice(0, 1)] : ['0', matched.slice(1)];
  });
  instance = { scan, unlink };
});

describe('invalidateRouteCache', () => {
  it('unlinks only route cache keys that start with a given prefix', async () => {
    await invalidateRouteCache(['apileaderboard', 'projectlistcache']);

    expect(unlink.mock.calls.flat()).toEqual([
      'nitro:routes:_:apileaderboard.abc.json',
      'nitro:routes:_:apileaderboardco.def.json',
      'nitro:handlers:_:projectlistcache0f3a.json',
    ]);
  });

  it('lets Redis match the keys instead of listing the keyspace', async () => {
    await invalidateRouteCache(['apileaderboard']);

    expect(getKeys).not.toHaveBeenCalled();
    expect(scan.mock.calls.map(([, , pattern]) => pattern)).toEqual([
      'nitro:*:_:apileaderboard*',
      'nitro:*:_:apileaderboard*',
    ]);
  });

  it('does nothing and warns when the Redis mount has no client', async () => {
    instance = new Map();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(invalidateRouteCache(['apileaderboard'])).resolves.toBeUndefined();
    expect(unlink).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('Route cache invalidation skipped: no Redis client');
  });

  it('swallows Redis errors', async () => {
    scan.mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(invalidateRouteCache(['apileaderboard'])).resolves.toBeUndefined();
  });
});
