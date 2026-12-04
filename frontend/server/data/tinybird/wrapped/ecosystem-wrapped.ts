// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type {
  EcosystemWrapped,
  WrappedTopProject,
  WrappedTotals,
} from '~~/types/wrapped/wrapped.types';

import { fetchFromTinybird } from '../tinybird';
import { pickBusiestMonth, toCompletedMonths } from './wrapped-derive';

type TinybirdWrappedEcosystem = WrappedTotals & {
  year: number;
  activeProjectCount: number;
  monthlyActivityCounts: number[];
  name?: string;
  slug?: string;
  logoUrl?: string;
  // 0 when unknown, and absent until the Tinybird pipe returns it.
  firstContributionYear?: number;
};

const TOP_PROJECT_METRICS = ['activity', 'contributors', 'newContributors', 'growth'] as const;

// Without a collection slug the story covers every project; with one, a single foundation collection.
export async function fetchEcosystemWrapped(
  collectionSlug?: string,
): Promise<EcosystemWrapped | null> {
  const scope = collectionSlug ? { collectionSlug } : {};
  const [summary, ...topProjects] = await Promise.all([
    fetchFromTinybird<TinybirdWrappedEcosystem[]>(
      collectionSlug ? '/v0/pipes/wrapped_collection.json' : '/v0/pipes/wrapped_ecosystem.json',
      scope,
    ),
    ...TOP_PROJECT_METRICS.map((metric) =>
      fetchFromTinybird<WrappedTopProject[]>('/v0/pipes/wrapped_top_projects.json', {
        ...scope,
        metric,
        limit: 5,
      }),
    ),
  ]);

  const row = summary.data?.[0];
  if (!row) return null;

  const { year, monthlyActivityCounts, name, slug, logoUrl, firstContributionYear, ...totals } =
    row;
  const monthly = toCompletedMonths(monthlyActivityCounts);
  const [activity, contributors, newContributors, growth] = topProjects.map(
    (response) => response.data || [],
  );

  return {
    year,
    ...(collectionSlug && {
      collection: { name: name || '', slug: slug || collectionSlug, logoUrl: logoUrl || '' },
    }),
    firstContributionYear: firstContributionYear || null,
    totals,
    monthly,
    busiestMonth: pickBusiestMonth(monthly),
    topProjects: {
      activity: activity || [],
      contributors: contributors || [],
      newContributors: newContributors || [],
      growth: growth || [],
    },
  };
}
