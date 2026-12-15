// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, test, vi } from 'vitest';

const mockFetchFromTinybird = vi.fn();

const summaryRow = {
  year: 2026,
  monthlyActivityCounts: [100, 300, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  name: 'Kubernetes',
  slug: 'k8s',
  logoUrl: 'https://example.com/k8s.png',
  activityCount: 500,
  contributorCount: 50,
  newContributorCount: 20,
  organizationCount: 10,
  commitCount: 100,
  prMergedCount: 0,
  linesAdded: 1000,
  linesDeleted: 400,
  prevActivityCount: 400,
  prevContributorCount: 40,
  prevOrganizationCount: 2,
  activityRank: 30,
  contributorRank: 10,
  newContributorRank: 5,
  organizationRank: 50,
  commitRank: 40,
  prMergedRank: 900,
  totalCount: 1000,
};

describe('fetchProjectWrapped', () => {
  beforeEach(() => {
    mockFetchFromTinybird.mockReset();
    vi.doMock(import('../tinybird'), () => ({ fetchFromTinybird: mockFetchFromTinybird }));
  });

  test('returns null when the project has no Wrapped row', async () => {
    const { fetchProjectWrapped } = await import('./project-wrapped');
    mockFetchFromTinybird.mockResolvedValueOnce({ data: [] });

    expect(await fetchProjectWrapped('k8s')).toBeNull();
    expect(mockFetchFromTinybird).toHaveBeenCalledTimes(1);
  });

  test('keeps the story when secondary sources fail', async () => {
    const { fetchProjectWrapped } = await import('./project-wrapped');
    mockFetchFromTinybird.mockImplementation(async (path: string) => {
      if (path.includes('wrapped_project')) return { data: [summaryRow] };
      if (path.includes('project_insights'))
        return { data: [{ healthScoreV2: 70, healthMaxScore: 100, healthLabel: 'healthy' }] };
      throw new Error('boom');
    });

    const wrapped = await fetchProjectWrapped('k8s');

    expect(wrapped?.project.slug).toBe('k8s');
    expect(wrapped?.totals.prevOrganizationCount).toBe(2);
    expect(wrapped?.busiestMonth).toEqual({ month: 2, activityCount: 300 });
    expect(wrapped?.healthScore).toEqual({ value: 70, max: 100 });
    expect(wrapped?.topContributors).toEqual([]);
    expect(wrapped?.rhythm).toBeNull();
    expect(wrapped?.countryCount).toBeNull();
    expect(wrapped?.starsGained).toBeNull();
    expect(wrapped?.ranks.map((rank) => rank.metric)).not.toContain('prMerged');
    expect(wrapped?.bestRank).toMatchObject({ metric: 'newContributors', topPercent: 1 });
  });

  test.each(['fair', 'concerning', 'critical', null])(
    'hides a %s health score',
    async (healthLabel) => {
      const { fetchProjectWrapped } = await import('./project-wrapped');
      mockFetchFromTinybird.mockImplementation(async (path: string) => {
        if (path.includes('wrapped_project')) return { data: [summaryRow] };
        if (path.includes('project_insights'))
          return { data: [{ healthScoreV2: 55, healthMaxScore: 100, healthLabel }] };
        return { data: [] };
      });

      expect((await fetchProjectWrapped('k8s'))?.healthScore).toBeNull();
    },
  );

  test('leaves contributors without a known country out of the reach slide', async () => {
    const { fetchProjectWrapped } = await import('./project-wrapped');
    mockFetchFromTinybird.mockImplementation(async (path: string) => {
      if (path.includes('wrapped_project')) return { data: [summaryRow] };
      if (path.includes('contributors_geo_distribution')) {
        return {
          data: [
            { country: 'Unknown', flag: '❓', country_code: 'XX', contributorCount: 30 },
            { country: 'India', flag: '🇮🇳', country_code: 'IN', contributorCount: 10 },
          ],
        };
      }
      return { data: [] };
    });

    const wrapped = await fetchProjectWrapped('k8s');

    expect(wrapped?.countryCount).toBe(1);
    expect(wrapped?.topCountries.map((country) => country.name)).toEqual(['India']);
  });
});
