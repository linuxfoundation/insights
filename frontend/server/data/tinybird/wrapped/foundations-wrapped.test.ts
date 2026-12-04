// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, test, vi } from 'vitest';

const mockFetchFromTinybird = vi.fn();

describe('fetchWrappedFoundations', () => {
  beforeEach(() => {
    mockFetchFromTinybird.mockReset();
    vi.doMock(import('../tinybird'), () => ({ fetchFromTinybird: mockFetchFromTinybird }));
  });

  test('lists the foundation collections from the wrapped_collections pipe', async () => {
    const { fetchWrappedFoundations } = await import('./foundations-wrapped');
    mockFetchFromTinybird.mockResolvedValue({
      data: [
        {
          name: 'Cloud Native Computing Foundation (CNCF)',
          slug: 'cncf',
          logoUrl: null,
          activityCount: '4425330',
          contributorCount: 45854,
          activeProjectCount: 241,
        },
      ],
    });

    expect(await fetchWrappedFoundations()).toEqual([
      {
        name: 'Cloud Native Computing Foundation (CNCF)',
        slug: 'cncf',
        logoUrl: '',
        activityCount: 4425330,
        contributorCount: 45854,
        activeProjectCount: 241,
      },
    ]);
    expect(mockFetchFromTinybird).toHaveBeenCalledWith('/v0/pipes/wrapped_collections.json', {});
  });

  test('returns an empty list when no foundation has a story', async () => {
    const { fetchWrappedFoundations } = await import('./foundations-wrapped');
    mockFetchFromTinybird.mockResolvedValue({ data: [] });

    expect(await fetchWrappedFoundations()).toEqual([]);
  });
});
