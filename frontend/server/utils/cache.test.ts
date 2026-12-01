// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { describe, it, expect, vi } from 'vitest';

import { invalidateRouteCache } from './cache';

const removeItem = vi.fn();
vi.stubGlobal(
  'useStorage',
  vi.fn(() => ({
    getKeys: async () => [
      'nitro:routes:_:apileaderboard.abc.json',
      'auth:revoked_sub:auth0|leaderboardfan',
      'nitro:routes:_:index.def.json',
    ],
    removeItem,
  })),
);

describe('invalidateRouteCache', () => {
  it('removes matching cache keys but never session revocations', async () => {
    await invalidateRouteCache(['leaderboard']);

    expect(removeItem.mock.calls.map(([key]) => key)).toEqual([
      'nitro:routes:_:apileaderboard.abc.json',
    ]);
  });
});
