// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { DateTime } from 'luxon';

import type {
  TinybirdActivityHeatmapData,
  TinybirdContributorsLeaderboardData,
  TinybirdOrganizationsLeaderboardData,
} from '~~/server/data/tinybird/responses.types';
import type { ProjectWrapped, WrappedCountry, WrappedTotals } from '~~/types/wrapped/wrapped.types';

import { fetchFromTinybird } from '../tinybird';
import {
  WRAPPED_YEAR,
  buildRanks,
  deriveRhythm,
  pickBestRank,
  pickBusiestMonth,
  toCompletedMonths,
} from './wrapped-derive';

type TinybirdWrappedProject = WrappedTotals & {
  year: number;
  monthlyActivityCounts: number[];
  name: string;
  slug: string;
  logoUrl: string;
  activityRank: number;
  contributorRank: number;
  newContributorRank: number;
  organizationRank: number;
  commitRank: number;
  prMergedRank: number;
  totalCount: number;
};

type TinybirdGeoData = {
  country: string;
  flag: string;
  country_code: string;
  contributorCount: number;
};
type TinybirdHealthScore = {
  healthScoreV2: number | null;
  healthMaxScore: number | null;
  healthLabel: string | null;
};
type TinybirdActivityCount = { activityCount: number };

export function getWrappedDateRange(): { startDate: DateTime; endDate: DateTime } {
  const startDate = DateTime.utc(WRAPPED_YEAR, 1, 1);
  const yearEnd = DateTime.utc(WRAPPED_YEAR + 1, 1, 1);
  const tomorrow = DateTime.utc().plus({ days: 1 }).startOf('day');
  return { startDate, endDate: tomorrow < yearEnd ? tomorrow : yearEnd };
}

const SHOWN_HEALTH_LABELS = ['healthy', 'excellent'];

function toShownHealthScore(row?: TinybirdHealthScore): ProjectWrapped['healthScore'] {
  if (typeof row?.healthScoreV2 !== 'number') return null;
  if (!SHOWN_HEALTH_LABELS.includes(row.healthLabel ?? '')) return null;
  return { value: row.healthScoreV2, max: row.healthMaxScore ?? 100 };
}

// Secondary sources only decorate slides, so a failure drops that slide instead of the whole story.
async function optional<T>(label: string, run: () => Promise<T>): Promise<T | null> {
  try {
    return await run();
  } catch (error) {
    console.warn(`Wrapped: ${label} unavailable`, error);
    return null;
  }
}

export async function fetchProjectWrapped(project: string): Promise<ProjectWrapped | null> {
  const { startDate, endDate } = getWrappedDateRange();
  const range = { project, startDate, endDate };

  const summary = await fetchFromTinybird<TinybirdWrappedProject[]>(
    '/v0/pipes/wrapped_project.json',
    { project },
  );
  const row = summary.data?.[0];
  if (!row) return null;

  const [contributors, organizations, heatmap, geo, health, stars] = await Promise.all([
    optional('contributors', () =>
      fetchFromTinybird<TinybirdContributorsLeaderboardData[]>(
        '/v0/pipes/contributors_leaderboard.json',
        { ...range, limit: 5 },
      ),
    ),
    optional('organizations', () =>
      fetchFromTinybird<TinybirdOrganizationsLeaderboardData[]>(
        '/v0/pipes/organizations_leaderboard.json',
        { ...range, limit: 5 },
      ),
    ),
    optional('rhythm', () =>
      fetchFromTinybird<TinybirdActivityHeatmapData[]>(
        '/v0/pipes/activity_heatmap_by_weekday_and_2hours_blocks.json',
        range,
      ),
    ),
    optional('countries', () =>
      fetchFromTinybird<TinybirdGeoData[]>('/v0/pipes/contributors_geo_distribution.json', range),
    ),
    optional('health score', () =>
      fetchFromTinybird<TinybirdHealthScore[]>('/v0/pipes/project_insights.json', {
        slug: project,
      }),
    ),
    optional('stars', () =>
      fetchFromTinybird<TinybirdActivityCount[]>('/v0/pipes/stars_count.json', range),
    ),
  ]);

  const months = toCompletedMonths(row.monthlyActivityCounts);

  const countries: WrappedCountry[] = (geo?.data || [])
    .filter((item) => item.country_code && item.country !== 'Unknown' && item.contributorCount > 0)
    .sort((a, b) => b.contributorCount - a.contributorCount)
    .map((item) => ({
      name: item.country,
      code: item.country_code,
      flag: item.flag,
      count: item.contributorCount,
    }));

  const ranks = buildRanks(
    [
      { metric: 'activity', rank: row.activityRank, value: row.activityCount },
      { metric: 'contributors', rank: row.contributorRank, value: row.contributorCount },
      { metric: 'newContributors', rank: row.newContributorRank, value: row.newContributorCount },
      { metric: 'organizations', rank: row.organizationRank, value: row.organizationCount },
      { metric: 'commits', rank: row.commitRank, value: row.commitCount },
      { metric: 'prMerged', rank: row.prMergedRank, value: row.prMergedCount },
    ],
    row.totalCount,
  );

  return {
    year: row.year,
    project: { name: row.name, slug: row.slug, logoUrl: row.logoUrl },
    totals: {
      activityCount: row.activityCount,
      contributorCount: row.contributorCount,
      newContributorCount: row.newContributorCount,
      organizationCount: row.organizationCount,
      commitCount: row.commitCount,
      prMergedCount: row.prMergedCount,
      linesAdded: row.linesAdded,
      linesDeleted: row.linesDeleted,
      prevActivityCount: row.prevActivityCount,
      prevContributorCount: row.prevContributorCount,
      prevOrganizationCount: row.prevOrganizationCount,
    },
    ranks,
    bestRank: pickBestRank(ranks),
    topContributors: (contributors?.data || []).map((item) => ({
      name: item.displayName,
      avatar: item.avatar,
      contributionCount: item.contributionCount,
    })),
    topOrganizations: (organizations?.data || []).map((item) => ({
      name: item.displayName,
      logo: item.logo,
      contributionCount: item.contributionCount,
    })),
    monthly: months,
    busiestMonth: pickBusiestMonth(months),
    rhythm: heatmap ? deriveRhythm(heatmap.data || []) : null,
    countryCount: geo ? countries.length : null,
    topCountries: countries.slice(0, 3),
    starsGained: stars?.data?.[0]?.activityCount ?? null,
    healthScore: toShownHealthScore(health?.data?.[0]),
  };
}
