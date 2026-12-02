// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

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

vi.stubGlobal(
  'useStorage',
  vi.fn(() => ({ getMount: () => ({ driver: { getInstance: () => instance, getKeys } }) })),
);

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

  it('does nothing without a Redis mount', async () => {
    instance = new Map();

    await expect(invalidateRouteCache(['apileaderboard'])).resolves.toBeUndefined();
    expect(unlink).not.toHaveBeenCalled();
  });

  it('swallows Redis errors', async () => {
    scan.mockRejectedValue(new Error('down'));
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(invalidateRouteCache(['apileaderboard'])).resolves.toBeUndefined();
  });
});
