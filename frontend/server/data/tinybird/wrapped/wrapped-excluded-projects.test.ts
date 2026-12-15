// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, test, vi } from 'vitest';

const mockFetchFromTinybird = vi.fn();

describe('fetchWrappedExcludedProjectSlugs', () => {
  beforeEach(() => {
    mockFetchFromTinybird.mockReset();
    vi.doMock(import('../tinybird'), () => ({ fetchFromTinybird: mockFetchFromTinybird }));
  });

  test('merges the static list with the pipe slugs, lowercased and deduped', async () => {
    const { fetchWrappedExcludedProjectSlugs } = await import('./wrapped-excluded-projects');
    mockFetchFromTinybird.mockResolvedValue({
      data: [{ slug: 'cncf' }, { slug: 'ACT' }, { slug: 'Overture' }],
    });

    const slugs = await fetchWrappedExcludedProjectSlugs();

    expect(mockFetchFromTinybird).toHaveBeenCalledWith(
      '/v0/pipes/foundation_named_projects_list.json',
      {},
    );
    expect(slugs.sort()).toEqual(['act', 'cncf', 'overture']);
  });

  test('falls back to the static list when the pipe returns no rows', async () => {
    const { fetchWrappedExcludedProjectSlugs } = await import('./wrapped-excluded-projects');
    mockFetchFromTinybird.mockResolvedValue({ data: [] });

    expect(await fetchWrappedExcludedProjectSlugs()).toEqual(['overture']);
  });
});
