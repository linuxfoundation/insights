// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll } from 'vitest';

const mockGetQuery = vi.fn();

vi.mock('~~/server/data/tinybird/tinybird', () => ({ fetchFromTinybird: vi.fn() }));

global.defineEventHandler = vi.fn((handler) => handler);
global.getQuery = mockGetQuery;

let projectListCacheKey: (event: H3Event) => string;

beforeAll(async () => {
  ({ projectListCacheKey } = await import('./index'));
});

const keyFor = (query: Record<string, unknown>) => {
  mockGetQuery.mockReturnValue(query);
  return projectListCacheKey({} as H3Event);
};

describe('GET /api/project cache key', () => {
  it('ignores unknown query parameters', () => {
    const base = keyFor({ sort: 'name_asc', pageSize: '20' });
    expect(keyFor({ sort: 'name_asc', pageSize: '20', junk: 'a' })).toBe(base);
    expect(keyFor({ sort: 'name_asc', pageSize: '20', junk: 'b', other: '1' })).toBe(base);
  });

  it('maps every oversized pageSize to the capped page', () => {
    expect(keyFor({ pageSize: '2000000000' })).toBe(keyFor({ pageSize: '100' }));
    expect(keyFor({ pageSize: '999' })).toBe(keyFor({ pageSize: '100' }));
  });

  it('normalizes sort to an allowed field and direction', () => {
    const base = keyFor({ sort: 'name_asc' });
    expect(keyFor({ sort: 'name_asc_a' })).toBe(base);
    expect(keyFor({ sort: 'name_asc_b' })).toBe(base);
    expect(keyFor({ sort: 'bogus_asc' })).toBe(base);
    expect(keyFor({ sort: 'name_sideways' })).toBe(base);
    expect(keyFor({})).toBe(base);
    expect(keyFor({ sort: 'contributorCount_desc' })).not.toBe(base);
  });

  it('never shares a key between a rejected healthBreakdown size and a valid one', () => {
    expect(keyFor({ healthBreakdown: 'true', pageSize: '101' })).not.toBe(
      keyFor({ healthBreakdown: 'true', pageSize: '100' }),
    );
  });

  it('keeps known parameters apart', () => {
    expect(keyFor({ pageSize: '20' })).not.toBe(keyFor({ pageSize: '50' }));
    expect(keyFor({ collectionSlug: 'cncf' })).not.toBe(keyFor({}));
  });

  it('starts with the prefix collection invalidation matches on', () => {
    expect(keyFor({})).toMatch(/^projectlistcache[0-9a-f]{64}$/);
  });
});
