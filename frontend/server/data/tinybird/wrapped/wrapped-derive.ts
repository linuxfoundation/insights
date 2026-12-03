// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { TinybirdActivityHeatmapData } from '~~/server/data/tinybird/responses.types';
import type {
  WrappedMonth,
  WrappedRank,
  WrappedRankMetric,
  WrappedRhythm,
} from '~~/types/wrapped/wrapped.types';

export const WRAPPED_YEAR = 2026;

const WEEKEND_PERSONA_SHARE = 0.25;
const NIGHT_PERSONA_SHARE = 0.3;
const EARLY_PERSONA_SHARE = 0.2;

export function toTopPercent(rank: number, total: number): number {
  if (total <= 0) return 100;
  return Math.max(1, Math.ceil((rank / total) * 100));
}

export function buildRanks(
  entries: { metric: WrappedRankMetric; rank: number; value: number }[],
  total: number,
): WrappedRank[] {
  return entries
    .filter((entry) => entry.value > 0 && entry.rank > 0)
    .map(({ metric, rank }) => ({ metric, rank, total, topPercent: toTopPercent(rank, total) }));
}

export function pickBestRank(ranks: WrappedRank[]): WrappedRank | null {
  return ranks.reduce<WrappedRank | null>(
    (best, rank) => (!best || rank.rank < best.rank ? rank : best),
    null,
  );
}

/** Monthly series up to the last finished month, so months still to come never show as empty. */
export function toCompletedMonths(counts: number[], now = new Date()): WrappedMonth[] {
  const year = now.getUTCFullYear();
  const completed = year > WRAPPED_YEAR ? 12 : year < WRAPPED_YEAR ? 0 : now.getUTCMonth();
  // January has no finished month yet, so it keeps its own partial month.
  return counts
    .slice(0, Math.max(1, completed))
    .map((activityCount, index) => ({ month: index + 1, activityCount }));
}

export function pickBusiestMonth(monthly: WrappedMonth[]): WrappedMonth | null {
  return monthly.reduce<WrappedMonth | null>(
    (best, month) =>
      month.activityCount > 0 && (!best || month.activityCount > best.activityCount) ? month : best,
    null,
  );
}

// Weekday 1 = Monday; twoHoursBlock is the starting UTC hour of a 2-hour window.
export function deriveRhythm(heatmap: TinybirdActivityHeatmapData[]): WrappedRhythm | null {
  const total = heatmap.reduce((sum, cell) => sum + cell.activityCount, 0);
  if (total === 0) return null;

  const shareOf = (match: (cell: TinybirdActivityHeatmapData) => boolean) =>
    heatmap.filter(match).reduce((sum, cell) => sum + cell.activityCount, 0) / total;

  const weekendShare = shareOf((cell) => cell.weekday >= 6);
  const nightShare = shareOf((cell) => cell.twoHoursBlock >= 20 || cell.twoHoursBlock < 4);
  const earlyShare = shareOf((cell) => cell.twoHoursBlock >= 4 && cell.twoHoursBlock < 8);

  // The busiest single weekday × 2-hour cell, so the slot shown always had activity.
  const peak = heatmap.reduce((best, cell) =>
    cell.activityCount > best.activityCount ? cell : best,
  );

  let persona: WrappedRhythm['persona'] = 'weekday-warriors';
  if (weekendShare >= WEEKEND_PERSONA_SHARE) persona = 'weekend-hackers';
  else if (nightShare >= NIGHT_PERSONA_SHARE) persona = 'night-owls';
  else if (earlyShare >= EARLY_PERSONA_SHARE) persona = 'early-birds';

  return {
    persona,
    peakWeekday: peak.weekday,
    peakHour: peak.twoHoursBlock,
    weekendShare,
    nightShare,
  };
}
