// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockFetchFromTinybird = vi.fn();
const mockGetQuery = vi.fn();
const mockIsVisibleBySlug = vi.fn();
const mockGetOptionalUser = vi.fn();

vi.mock('~~/server/data/tinybird/tinybird', () => ({
  fetchFromTinybird: (...args: unknown[]) => mockFetchFromTinybird(...args),
}));

vi.mock('~~/server/repo/communityCollection.repo', () => ({
  CommunityCollectionRepository: class {
    isVisibleBySlug = mockIsVisibleBySlug;
  },
}));

vi.mock('~~/server/utils/jwt', () => ({
  getOptionalUser: (...args: unknown[]) => mockGetOptionalUser(...args),
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn((error) => error);
global.getQuery = mockGetQuery;

type Handler = (event: H3Event) => Promise<{ data: Record<string, unknown>[] }>;

const routes: [string, string][] = [
  ['GET /api/leaderboard', './index'],
  ['GET /api/leaderboard/:type', './[type]'],
];

const handlers: Record<string, Handler> = {};

beforeAll(async () => {
  for (const [, path] of routes) {
    handlers[path] = (await import(path)).default as unknown as Handler;
  }
});

const row = {
  rank: 1,
  id: 'p1',
  name: 'Kubernetes',
  slug: 'kubernetes',
  leaderboardType: 'stars',
  isLF: 1,
  collectionsSlugs: ['cncf', 'other-list'],
};

const event = (cmDbPool: unknown = {}) =>
  ({ context: { params: { type: 'stars' }, cmDbPool } }) as unknown as H3Event;

beforeEach(() => {
  vi.clearAllMocks();
  mockFetchFromTinybird.mockResolvedValue({ data: [row] });
  mockGetOptionalUser.mockResolvedValue(null);
});

describe.each(routes)('%s', (_name, path) => {
  it('leaves collection slugs out of every row', async () => {
    mockGetQuery.mockReturnValue({});

    const res = await handlers[path]!(event());

    expect(res.data).toHaveLength(1);
    expect(res.data[0]).not.toHaveProperty('collectionsSlugs');
    expect(res.data[0]).toMatchObject({ slug: 'kubernetes', isLF: true });
  });

  it('returns 404 and skips Tinybird when the collection is not visible to the caller', async () => {
    mockGetQuery.mockReturnValue({ collectionSlug: 'other-list' });
    mockIsVisibleBySlug.mockResolvedValue(false);

    await expect(handlers[path]!(event())).rejects.toMatchObject({ statusCode: 404 });
    expect(mockIsVisibleBySlug).toHaveBeenCalledWith('other-list', null);
    expect(mockFetchFromTinybird).not.toHaveBeenCalled();
  });

  it('filters by a visible collection', async () => {
    mockGetQuery.mockReturnValue({ collectionSlug: 'cncf' });
    mockIsVisibleBySlug.mockResolvedValue(true);

    await handlers[path]!(event());

    expect(mockFetchFromTinybird).toHaveBeenCalledWith(
      '/v0/pipes/leaderboards.json',
      expect.objectContaining({ collectionSlug: 'cncf' }),
    );
  });

  it('passes the signed-in user to the visibility check', async () => {
    mockGetQuery.mockReturnValue({ collectionSlug: 'my-list' });
    mockGetOptionalUser.mockResolvedValue({ sub: 'auth0|owner' });
    mockIsVisibleBySlug.mockResolvedValue(true);

    await handlers[path]!(event());

    expect(mockIsVisibleBySlug).toHaveBeenCalledWith('my-list', 'auth0|owner');
  });

  it('returns 503 for a collection filter when the collections database is off', async () => {
    mockGetQuery.mockReturnValue({ collectionSlug: 'cncf' });

    await expect(handlers[path]!(event(null))).rejects.toMatchObject({ statusCode: 503 });
    expect(mockFetchFromTinybird).not.toHaveBeenCalled();
  });
});

describe('GET /api/leaderboard/:type', () => {
  it('returns 404 for an unknown leaderboard type without querying Tinybird', async () => {
    mockGetQuery.mockReturnValue({});
    const unknown = {
      context: { params: { type: 'made-up' }, cmDbPool: {} },
    } as unknown as H3Event;

    await expect(handlers['./[type]']!(unknown)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockFetchFromTinybird).not.toHaveBeenCalled();
  });
});
