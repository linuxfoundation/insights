// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mockFetchFromTinybird = vi.fn();

const summaryRow = {
  year: 2026,
  monthlyActivityCounts: [10, 50, 20, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  activityCount: 80,
  contributorCount: 12,
  newContributorCount: 5,
  organizationCount: 3,
  commitCount: 40,
  prMergedCount: 7,
  linesAdded: 900,
  linesDeleted: 300,
  prevActivityCount: 60,
  prevContributorCount: 10,
  activeProjectCount: 4,
};

const topProject = { name: 'Kubernetes', slug: 'k8s', logoUrl: '', value: 50, previousValue: 40 };

describe('fetchEcosystemWrapped', () => {
  beforeEach(() => {
    mockFetchFromTinybird.mockReset();
    vi.doMock(import('../tinybird'), () => ({ fetchFromTinybird: mockFetchFromTinybird }));
  });

  test('returns null when the ecosystem row is missing', async () => {
    const { fetchEcosystemWrapped } = await import('./ecosystem-wrapped');
    mockFetchFromTinybird.mockResolvedValue({ data: [] });

    expect(await fetchEcosystemWrapped()).toBeNull();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test('splits the summary into totals and the finished months', async () => {
    vi.useFakeTimers({ now: new Date(Date.UTC(2027, 0, 15)), toFake: ['Date'] });
    const { fetchEcosystemWrapped } = await import('./ecosystem-wrapped');
    mockFetchFromTinybird.mockImplementation(async (path: string, query: { metric?: string }) => {
      if (path.includes('wrapped_ecosystem')) return { data: [summaryRow] };
      return { data: query.metric === 'activity' ? [topProject] : [] };
    });

    const wrapped = await fetchEcosystemWrapped();

    expect(wrapped?.year).toBe(2026);
    expect(wrapped?.totals).not.toHaveProperty('year');
    expect(wrapped?.totals).not.toHaveProperty('monthlyActivityCounts');
    expect(wrapped?.totals.activeProjectCount).toBe(4);
    expect(wrapped?.monthly.map((month) => month.month)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12,
    ]);
    expect(wrapped?.busiestMonth).toEqual({ month: 2, activityCount: 50 });
    expect(wrapped?.topProjects).toEqual({
      activity: [topProject],
      contributors: [],
      newContributors: [],
      growth: [],
    });
  });

  test('scopes the summary and rankings to a foundation collection', async () => {
    const { fetchEcosystemWrapped } = await import('./ecosystem-wrapped');
    const collectionRow = {
      ...summaryRow,
      name: 'CNCF',
      slug: 'cncf',
      logoUrl: 'cncf.svg',
      firstContributionYear: 2014,
    };
    mockFetchFromTinybird.mockImplementation(async (path: string) =>
      path.includes('wrapped_collection') ? { data: [collectionRow] } : { data: [] },
    );

    const wrapped = await fetchEcosystemWrapped('cncf');

    expect(wrapped?.collection).toEqual({ name: 'CNCF', slug: 'cncf', logoUrl: 'cncf.svg' });
    expect(wrapped?.totals).not.toHaveProperty('name');
    expect(wrapped?.firstContributionYear).toBe(2014);
    expect(wrapped?.totals).not.toHaveProperty('firstContributionYear');
    expect(mockFetchFromTinybird).toHaveBeenCalledWith('/v0/pipes/wrapped_collection.json', {
      collectionSlug: 'cncf',
    });
    expect(mockFetchFromTinybird).toHaveBeenCalledWith('/v0/pipes/wrapped_top_projects.json', {
      collectionSlug: 'cncf',
      metric: 'growth',
      limit: 5,
    });
  });

  test('falls back to empty lists when a top-projects response has no data', async () => {
    const { fetchEcosystemWrapped } = await import('./ecosystem-wrapped');
    mockFetchFromTinybird.mockImplementation(async (path: string) =>
      path.includes('wrapped_ecosystem') ? { data: [summaryRow] } : {},
    );

    const wrapped = await fetchEcosystemWrapped();

    expect(wrapped?.topProjects.growth).toEqual([]);
    // The summary row here has no first contribution year, as before the pipe returns it.
    expect(wrapped?.firstContributionYear).toBeNull();
  });
});
