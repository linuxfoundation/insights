// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, test, vi } from 'vitest';

import { FEATURED_WRAPPED_FOUNDATIONS } from '~~/config/wrapped-foundations';

const mockFetchFromTinybird = vi.fn();

const row = (slug: string) => ({
  name: slug.toUpperCase(),
  slug,
  logoUrl: null,
  activityCount: '4425330',
  contributorCount: 45854,
  activeProjectCount: 241,
});

describe('fetchWrappedFoundations', () => {
  beforeEach(() => {
    mockFetchFromTinybird.mockReset();
    vi.doMock(import('../tinybird'), () => ({ fetchFromTinybird: mockFetchFromTinybird }));
  });

  test('looks up each featured foundation and keeps the card order', async () => {
    const { fetchWrappedFoundations } = await import('./foundations-wrapped');
    mockFetchFromTinybird.mockImplementation(
      async (_path: string, query: { collectionSlug: string }) => ({
        data: [row(query.collectionSlug)],
      }),
    );

    const foundations = await fetchWrappedFoundations();

    expect(foundations.map(({ slug }) => slug)).toEqual(
      FEATURED_WRAPPED_FOUNDATIONS.map(({ slug }) => slug),
    );
    expect(foundations[1]).toEqual({
      name: 'CNCF',
      slug: 'cncf',
      logoUrl: '',
      activityCount: 4425330,
      contributorCount: 45854,
      activeProjectCount: 241,
    });
    expect(mockFetchFromTinybird).toHaveBeenCalledWith('/v0/pipes/wrapped_collection.json', {
      collectionSlug: 'cncf',
    });
  });

  test('leaves out a foundation without a story', async () => {
    const { fetchWrappedFoundations } = await import('./foundations-wrapped');
    mockFetchFromTinybird.mockImplementation(
      async (_path: string, query: { collectionSlug: string }) => ({
        data: query.collectionSlug === 'finos' ? [] : [row(query.collectionSlug)],
      }),
    );

    const foundations = await fetchWrappedFoundations();

    expect(foundations).toHaveLength(FEATURED_WRAPPED_FOUNDATIONS.length - 1);
    expect(foundations.map(({ slug }) => slug)).not.toContain('finos');
  });

  test('fails as a whole when one lookup fails', async () => {
    const { fetchWrappedFoundations } = await import('./foundations-wrapped');
    mockFetchFromTinybird.mockImplementation(
      async (_path: string, query: { collectionSlug: string }) => {
        if (query.collectionSlug === 'cncf') throw new Error('Tinybird is down');
        return { data: [row(query.collectionSlug)] };
      },
    );

    await expect(fetchWrappedFoundations()).rejects.toThrow('Tinybird is down');
  });
});
