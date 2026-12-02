// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockInvalidateRouteCache = vi.fn();
const mockReadBody = vi.fn();
const mockFindById = vi.fn();
const mockUpdate = vi.fn();
const mockDestroy = vi.fn();
const mockEnforceChatQuota = vi.fn();

vi.mock('~~/server/utils/chat-quota', () => ({
  COLLECTION_WRITE_LIMIT: 'limit',
  enforceChatQuota: (...args: unknown[]) => mockEnforceChatQuota(...args),
}));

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

  it('clears them when a public collection is deleted', async () => {
    mockDestroy.mockResolvedValue({ wasPublic: true });

    await deleteHandler(event);

    expect(mockDestroy).toHaveBeenCalledWith('c1', 'auth0|owner');
    expect(mockInvalidateRouteCache).toHaveBeenCalledWith([
      'apileaderboard',
      'projectlistcache',
      'apiseositemapcol',
      '__sitemap__colle',
    ]);
  });

  it('keeps them when a private collection is deleted', async () => {
    mockDestroy.mockResolvedValue({ wasPublic: false });

    await deleteHandler(event);

    expect(mockDestroy).toHaveBeenCalledWith('c1', 'auth0|owner');
    expect(mockInvalidateRouteCache).not.toHaveBeenCalled();
  });
});

describe('collection write quota', () => {
  it('counts updates and deletes against the per-user quota', async () => {
    mockFindById.mockResolvedValue({ id: 'c1', name: 'List', isPrivate: true });
    mockReadBody.mockResolvedValue({ name: 'Renamed' });
    mockDestroy.mockResolvedValue({ wasPublic: false });

    await putHandler(event);
    await deleteHandler(event);

    expect(mockEnforceChatQuota.mock.calls).toEqual([
      [event, 'collectionWrite', { limitMessage: 'limit' }],
      [event, 'collectionWrite', { limitMessage: 'limit' }],
    ]);
  });

  it('stops a delete over the quota before it touches the database or cache', async () => {
    mockEnforceChatQuota.mockRejectedValueOnce({ statusCode: 429 });

    await expect(deleteHandler(event)).rejects.toMatchObject({ statusCode: 429 });
    expect(mockDestroy).not.toHaveBeenCalled();
    expect(mockInvalidateRouteCache).not.toHaveBeenCalled();
  });
});
