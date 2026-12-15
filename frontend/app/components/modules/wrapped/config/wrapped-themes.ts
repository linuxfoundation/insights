// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { formatNumber, formatNumberShort } from '~/components/shared/utils/formatter';
import { lfxColors } from '~/config/styles/colors';
import type { WrappedPersona, WrappedRankMetric } from '~~/types/wrapped/wrapped.types';

// Used for copy that renders before data loads; the API response carries the year for everything else.
export const WRAPPED_YEAR = 2026;

export interface WrappedTheme {
  background: string;
  ink: string;
  accent: string;
}

// Each slide is a duotone pulled from the LFX ramps, so the story stays on-brand.
export const wrappedThemes = {
  ink: { background: lfxColors.brand[800], ink: lfxColors.white, accent: lfxColors.brand[400] },
  violet: {
    background: lfxColors.discovery[900],
    ink: lfxColors.discovery[50],
    accent: lfxColors.discovery[300],
  },
  emerald: {
    background: lfxColors.positive[900],
    ink: lfxColors.positive[50],
    accent: lfxColors.positive[300],
  },
  amber: {
    background: lfxColors.warning[400],
    ink: lfxColors.brand[900],
    accent: lfxColors.warning[900],
  },
  night: { background: lfxColors.neutral[900], ink: lfxColors.white, accent: lfxColors.brand[300] },
  rose: {
    background: lfxColors.negative[900],
    ink: lfxColors.negative[50],
    accent: lfxColors.negative[300],
  },
  sky: {
    background: lfxColors.brand[300],
    ink: lfxColors.brand[900],
    accent: lfxColors.brand[700],
  },
} satisfies Record<string, WrappedTheme>;

export type WrappedThemeName = keyof typeof wrappedThemes;

export interface WrappedSlideConfig {
  key: string;
  theme: WrappedThemeName;
}

export const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const WEEKDAY_NAMES = [
  'Mondays',
  'Tuesdays',
  'Wednesdays',
  'Thursdays',
  'Fridays',
  'Saturdays',
  'Sundays',
];

export const PERSONA_COPY: Record<WrappedPersona, { title: string; line: string }> = {
  'weekday-warriors': {
    title: 'Weekday warriors',
    line: 'Most of the work landed Monday to Friday, in working hours.',
  },
  'night-owls': {
    title: 'Night owls',
    line: 'A big share of contributions arrived between 20:00 and 04:00 UTC.',
  },
  'weekend-hackers': {
    title: 'Weekend hackers',
    line: 'Saturdays and Sundays carried a real slice of the work.',
  },
  'early-birds': {
    title: 'Early birds',
    line: 'Plenty of work started between 04:00 and 08:00 UTC, before most inboxes opened.',
  },
};

export const RANK_METRIC_LABELS: Record<WrappedRankMetric, string> = {
  activity: 'contributions',
  contributors: 'active contributors',
  newContributors: 'new contributors',
  organizations: 'contributing organizations',
  commits: 'commits',
  prMerged: 'merged pull requests',
};

export const percentChange = (current: number, previous: number): number | null =>
  previous > 0 ? Math.round((current / previous - 1) * 100) : null;

// The growth line on the contributions slide; a decline is left unsaid.
export const growthOverLastYear = (current: number, previous: number): number | null => {
  const change = percentChange(current, previous);
  return change !== null && change > 0 ? change : null;
};

// Foundations formed too recently for a comparison with the previous year to mean much: their
// projects predate them, so the growth mostly reflects projects joining.
export const FOUNDATIONS_WITHOUT_GROWTH_LINE = ['agentic-ai-foundation-(aaif)'];

// Projects launched this year whose repositories carry history from before the project existed,
// so a comparison with the previous year would credit them with growth over a year they had no part in.
export const PROJECTS_WITHOUT_GROWTH_LINE = ['ocudu'];

export const projectGrowthOverLastYear = (
  slug: string,
  current: number,
  previous: number,
): number | null =>
  PROJECTS_WITHOUT_GROWTH_LINE.includes(slug) ? null : growthOverLastYear(current, previous);

// The contributor and organization growth lines; from 100% up a multiple reads better than a huge percentage.
export const formatGrowthLine = (growth: number, year: number): string =>
  growth >= 100
    ? `That's ${Math.round(growth / 100 + 1).toLocaleString('en-US')}× as many as in ${year - 1}.`
    : `That's ${growth}% more than in ${year - 1}.`;

// Multipliers read better than five-digit percentages for projects that exploded from a small base.
export const formatGrowth = (growth: number, year: number): string =>
  growth >= 1
    ? `${Math.round(growth + 1).toLocaleString('en-US')}× its ${year - 1} contributions`
    : `+${Math.round(growth * 100)}% contributions vs ${year - 1}`;

// Earlier slides count up to the exact number, so the summary repeats it exactly where it fits;
// compact notation would round 1,483 to "1.5K" and look like a different figure.
const SUMMARY_EXACT_COUNT_LIMIT = 10_000;

export const formatSummaryCount = (value: number): string =>
  value < SUMMARY_EXACT_COUNT_LIMIT ? formatNumber(value) : formatNumberShort(value);
