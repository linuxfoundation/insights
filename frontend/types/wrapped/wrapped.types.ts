// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

export type WrappedRankMetric =
  | 'activity'
  | 'contributors'
  | 'newContributors'
  | 'organizations'
  | 'commits'
  | 'prMerged';

export interface WrappedRank {
  metric: WrappedRankMetric;
  rank: number;
  total: number;
  // Rounded-up share of projects at or above this one, e.g. 3 for "top 3%"
  topPercent: number;
}

export interface WrappedTotals {
  activityCount: number;
  contributorCount: number;
  newContributorCount: number;
  organizationCount: number;
  commitCount: number;
  prMergedCount: number;
  linesAdded: number;
  linesDeleted: number;
  prevActivityCount: number;
  prevContributorCount: number;
}

export interface WrappedMonth {
  month: number; // 1-12
  activityCount: number;
}

export type WrappedPersona = 'weekday-warriors' | 'night-owls' | 'weekend-hackers' | 'early-birds';

export interface WrappedRhythm {
  persona: WrappedPersona;
  peakWeekday: number; // 1 = Monday
  peakHour: number; // start of the busiest 2-hour block, UTC
  weekendShare: number; // 0-1
  nightShare: number; // 0-1
}

export interface WrappedPerson {
  name: string;
  avatar: string;
  contributionCount: number;
}

export interface WrappedOrganization {
  name: string;
  logo: string;
  contributionCount: number;
}

export interface WrappedCountry {
  name: string;
  code: string;
  flag: string;
  count: number;
}

export interface ProjectWrapped {
  year: number;
  project: { name: string; slug: string; logoUrl: string };
  totals: WrappedTotals;
  ranks: WrappedRank[];
  bestRank: WrappedRank | null;
  topContributors: WrappedPerson[];
  topOrganizations: WrappedOrganization[];
  monthly: WrappedMonth[];
  busiestMonth: WrappedMonth | null;
  rhythm: WrappedRhythm | null;
  countryCount: number | null;
  topCountries: WrappedCountry[];
  starsGained: number | null;
  healthScore: { value: number; max: number } | null;
}

export interface WrappedTopProject {
  name: string;
  slug: string;
  logoUrl: string;
  value: number;
  previousValue: number;
}

export interface EcosystemWrapped {
  year: number;
  // Set when the story covers one foundation collection instead of every project.
  collection?: { name: string; slug: string; logoUrl: string };
  totals: WrappedTotals & { activeProjectCount: number };
  monthly: WrappedMonth[];
  busiestMonth: WrappedMonth | null;
  topProjects: {
    activity: WrappedTopProject[];
    contributors: WrappedTopProject[];
    newContributors: WrappedTopProject[];
    growth: WrappedTopProject[];
  };
}

// One foundation collection that has a Wrapped story, as listed on the discovery page and in its search.
export interface WrappedFoundation {
  name: string;
  slug: string;
  logoUrl: string;
  activityCount: number;
  contributorCount: number;
  activeProjectCount: number;
}
