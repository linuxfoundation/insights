// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockLike = vi.fn();
const mockUnlike = vi.fn();
const mockUseStorage = vi.fn();
const mockIsVisibleById = vi.fn();
const mockFindLikedByUser = vi.fn();
const mockFindLikedIds = vi.fn();

vi.mock('~~/server/repo/collectionLike.repo', () => ({
  CollectionLikeRepository: class {
    like = mockLike;
    unlike = mockUnlike;
    findLikedByUser = mockFindLikedByUser;
    findLikedIds = mockFindLikedIds;
  },
}));

vi.mock('~~/server/repo/communityCollection.repo', () => ({
  CommunityCollectionRepository: class {
    isVisibleById = mockIsVisibleById;
  },
}));

vi.mock('~~/server/repo/insightsSsoUser.repo', () => ({
  InsightsSsoUserRepository: class {
    upsert = vi.fn().mockResolvedValue({ id: 'auth0|liker' });
  },
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn((error) => error);
global.readBody = vi.fn().mockResolvedValue({ collectionId: 'c1' });
global.useStorage = mockUseStorage;
global.getQuery = vi.fn().mockReturnValue({});

type Handler = (event: H3Event) => Promise<unknown>;

let likeHandler: Handler;
let unlikeHandler: Handler;
let listHandler: Handler;
let idsHandler: Handler;

beforeAll(async () => {
  likeHandler = (await import('./index.post')).default as unknown as Handler;
  unlikeHandler = (await import('./index.delete')).default as unknown as Handler;
  listHandler = (await import('./index.get')).default as unknown as Handler;
  idsHandler = (await import('./ids.get')).default as unknown as Handler;
});

const event = {
  context: { user: { sub: 'auth0|liker', name: 'Liker' }, cmDbPool: {} },
} as unknown as H3Event;

beforeEach(() => {
  vi.clearAllMocks();
  mockIsVisibleById.mockResolvedValue(true);
});

describe('collection like and unlike', () => {
  it('like does not touch the shared Redis cache', async () => {
    await expect(likeHandler(event)).resolves.toEqual({ success: true });

    expect(mockLike).toHaveBeenCalledWith('c1', 'auth0|liker');
    expect(mockUseStorage).not.toHaveBeenCalled();
  });

  it('unlike does not touch the shared Redis cache', async () => {
    await expect(unlikeHandler(event)).resolves.toEqual({ success: true });

    expect(mockUnlike).toHaveBeenCalledWith('c1', 'auth0|liker');
    expect(mockUseStorage).not.toHaveBeenCalled();
  });

  it('like checks visibility against the caller', async () => {
    await likeHandler(event);

    expect(mockIsVisibleById).toHaveBeenCalledWith('c1', 'auth0|liker');
  });

  it('like returns 404 for a private collection the caller does not own', async () => {
    mockIsVisibleById.mockResolvedValue(false);

    await expect(likeHandler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockLike).not.toHaveBeenCalled();
  });

  it('reads and unlikes by the full sub, not its suffix', async () => {
    mockFindLikedByUser.mockResolvedValue({ data: [], total: 0 });
    mockFindLikedIds.mockResolvedValue([]);
    const other = {
      context: { user: { sub: 'github|liker' }, cmDbPool: {} },
    } as unknown as H3Event;

    await listHandler(other);
    await idsHandler(other);
    await unlikeHandler(other);

    expect(mockFindLikedByUser).toHaveBeenCalledWith('github|liker', expect.anything());
    expect(mockFindLikedIds).toHaveBeenCalledWith('github|liker');
    expect(mockUnlike).toHaveBeenCalledWith('c1', 'github|liker');
  });
});
