// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockInvalidateRouteCache = vi.fn();
const mockReadBody = vi.fn();
const mockFindById = vi.fn();
const mockUpdate = vi.fn();
const mockDestroy = vi.fn();

vi.mock('~~/server/utils/cache', () => ({
  invalidateRouteCache: (...args: unknown[]) => mockInvalidateRouteCache(...args),
}));

vi.mock('~~/server/repo/communityCollection.repo', () => ({
  CommunityCollectionRepository: class {
    findById = mockFindById;
    findOwnedState = mockFindById;
    update = mockUpdate;
    destroy = mockDestroy;
  },
}));

vi.mock('~~/server/repo/insightsSsoUser.repo', () => ({
  InsightsSsoUserRepository: class {
    upsert = vi.fn().mockResolvedValue({ id: 'auth0|owner' });
  },
}));

vi.mock('~~/server/utils/guardrail', () => ({
  checkGuardrails: vi.fn().mockResolvedValue({ blocked: false }),
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn((error) => error);
global.readBody = mockReadBody;

type Handler = (event: H3Event) => Promise<unknown>;

let putHandler: Handler;
let deleteHandler: Handler;

beforeAll(async () => {
  putHandler = (await import('./[id].put')).default as unknown as Handler;
  deleteHandler = (await import('./[id].delete')).default as unknown as Handler;
});

const event = {
  context: {
    user: { sub: 'auth0|owner', name: 'Owner' },
    params: { id: 'c1' },
    cmDbPool: {},
  },
} as unknown as H3Event;

beforeEach(() => {
  vi.clearAllMocks();
  mockUpdate.mockImplementation(async (_id, _user, _input, beforeWrite) => {
    await beforeWrite?.(await mockFindById());
    return { id: 'c1' };
  });
});

describe('collection updates and cached collection-filtered responses', () => {
  it('clears them when a public collection is made private', async () => {
    mockFindById.mockResolvedValue({ id: 'c1', name: 'List', isPrivate: false });
    mockReadBody.mockResolvedValue({ isPrivate: true });

    await putHandler(event);

    expect(mockInvalidateRouteCache).toHaveBeenCalledWith([
      'apileaderboard',
      'projectlistcache',
      'apiseositemapcol',
      '__sitemap__colle',
    ]);
  });

  it('keeps them when visibility does not change', async () => {
    mockFindById.mockResolvedValue({ id: 'c1', name: 'List', isPrivate: false });
    mockReadBody.mockResolvedValue({ name: 'Renamed' });

    await putHandler(event);

    expect(mockInvalidateRouteCache).not.toHaveBeenCalled();
  });

  it('clears them when a collection is deleted', async () => {
    await deleteHandler(event);

    expect(mockDestroy).toHaveBeenCalledWith('c1', 'auth0|owner');
    expect(mockInvalidateRouteCache).toHaveBeenCalledWith([
      'apileaderboard',
      'projectlistcache',
      'apiseositemapcol',
      '__sitemap__colle',
    ]);
  });
});
