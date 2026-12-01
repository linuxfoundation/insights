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

type Handler = (event: H3Event) => Promise<{ data: unknown[]; total: number }>;

let handler: Handler;

beforeAll(async () => {
  handler = (await import('./index')).default as unknown as Handler;
});

const event = { context: { cmDbPool: {} } } as unknown as H3Event;

beforeEach(() => {
  vi.clearAllMocks();
  mockGetOptionalUser.mockResolvedValue(null);
  mockFetchFromTinybird.mockImplementation((_path: string, params: Record<string, unknown>) =>
    Promise.resolve({
      data: params.count === true ? [{ 'count(id)': 1 }] : [{ id: 'p1', slug: 'k8s', isLF: 1 }],
    }),
  );
});

describe('GET /api/project collectionSlug filter', () => {
  it('returns 404 and skips Tinybird when the collection is not visible to the caller', async () => {
    mockGetQuery.mockReturnValue({ collectionSlug: 'other-list' });
    mockIsVisibleBySlug.mockResolvedValue(false);

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockIsVisibleBySlug).toHaveBeenCalledWith('other-list', null);
    expect(mockFetchFromTinybird).not.toHaveBeenCalled();
  });

  it('lists the projects of a visible collection', async () => {
    mockGetQuery.mockReturnValue({ collectionSlug: 'cncf' });
    mockIsVisibleBySlug.mockResolvedValue(true);

    const res = await handler(event);

    expect(res.total).toBe(1);
    for (const call of mockFetchFromTinybird.mock.calls) {
      expect(call[1]).toMatchObject({ collectionSlug: 'cncf' });
    }
  });

  it('skips the visibility check without a collection filter', async () => {
    mockGetQuery.mockReturnValue({});

    await handler(event);

    expect(mockIsVisibleBySlug).not.toHaveBeenCalled();
  });
});
