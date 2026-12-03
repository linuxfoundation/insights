// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type {
  EcosystemWrapped,
  WrappedTopProject,
  WrappedTotals,
} from '~~/types/wrapped/wrapped.types';

import { fetchFromTinybird } from '../tinybird';
import { pickBusiestMonth } from './wrapped-derive';

type TinybirdWrappedEcosystem = WrappedTotals & {
  year: number;
  activeProjectCount: number;
  monthlyActivityCounts: number[];
};

const TOP_PROJECT_METRICS = ['activity', 'contributors', 'newContributors', 'growth'] as const;

export async function fetchEcosystemWrapped(): Promise<EcosystemWrapped | null> {
  const [summary, ...topProjects] = await Promise.all([
    fetchFromTinybird<TinybirdWrappedEcosystem[]>('/v0/pipes/wrapped_ecosystem.json', {}),
    ...TOP_PROJECT_METRICS.map((metric) =>
      fetchFromTinybird<WrappedTopProject[]>('/v0/pipes/wrapped_top_projects.json', {
        metric,
        limit: 5,
      }),
    ),
  ]);

  const row = summary.data?.[0];
  if (!row) return null;

  const { year, monthlyActivityCounts, ...totals } = row;
  const monthly = monthlyActivityCounts.map((activityCount, index) => ({
    month: index + 1,
    activityCount,
  }));
  const [activity, contributors, newContributors, growth] = topProjects.map(
    (response) => response.data || [],
  );

  return {
    year,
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
