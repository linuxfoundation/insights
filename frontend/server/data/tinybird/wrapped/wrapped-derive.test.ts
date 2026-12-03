// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, test } from 'vitest';

import {
  buildRanks,
  deriveRhythm,
  pickBestRank,
  pickBusiestMonth,
  toCompletedMonths,
  toTopPercent,
} from './wrapped-derive';

describe('toTopPercent', () => {
  test('rounds up and never goes below 1', () => {
    expect(toTopPercent(1, 12000)).toBe(1);
    expect(toTopPercent(250, 1000)).toBe(25);
    expect(toTopPercent(251, 1000)).toBe(26);
    expect(toTopPercent(5, 0)).toBe(100);
  });
});

describe('buildRanks / pickBestRank', () => {
  test('drops metrics with no value and picks the lowest rank', () => {
    const ranks = buildRanks(
      [
        { metric: 'activity', rank: 40, value: 100 },
        { metric: 'commits', rank: 12, value: 30 },
        { metric: 'prMerged', rank: 3, value: 0 },
      ],
      1000,
    );
    expect(ranks.map((rank) => rank.metric)).toEqual(['activity', 'commits']);
    expect(pickBestRank(ranks)).toEqual({
      metric: 'commits',
      rank: 12,
      total: 1000,
      topPercent: 2,
    });
    expect(pickBestRank([])).toBeNull();
  });
});

describe('pickBusiestMonth', () => {
  test('returns the month with most activity, or null when all are empty', () => {
    expect(
      pickBusiestMonth([
        { month: 1, activityCount: 10 },
        { month: 2, activityCount: 30 },
        { month: 3, activityCount: 20 },
      ]),
    ).toEqual({ month: 2, activityCount: 30 });
    expect(pickBusiestMonth([{ month: 1, activityCount: 0 }])).toBeNull();
  });
});

describe('deriveRhythm', () => {
  test('returns null without activity', () => {
    expect(deriveRhythm([])).toBeNull();
  });

  test('labels weekday office-hours projects as weekday warriors', () => {
    const rhythm = deriveRhythm([
      { weekday: 2, twoHoursBlock: 14, activityCount: 80 },
      { weekday: 3, twoHoursBlock: 10, activityCount: 15 },
      { weekday: 6, twoHoursBlock: 12, activityCount: 5 },
    ]);
    expect(rhythm).toMatchObject({ persona: 'weekday-warriors', peakWeekday: 2, peakHour: 14 });
    expect(rhythm?.weekendShare).toBeCloseTo(0.05);
  });

  test('reports the busiest real cell, not the busiest weekday and hour picked apart', () => {
    // Tuesday and 10:00 each lead their own totals, but Tuesday 10:00 has no activity.
    const rhythm = deriveRhythm([
      { weekday: 2, twoHoursBlock: 14, activityCount: 30 },
      { weekday: 2, twoHoursBlock: 16, activityCount: 30 },
      { weekday: 3, twoHoursBlock: 10, activityCount: 35 },
      { weekday: 4, twoHoursBlock: 10, activityCount: 35 },
    ]);
    expect(rhythm).toMatchObject({ peakWeekday: 3, peakHour: 10 });
  });

  test('weekend share wins over night share', () => {
    const rhythm = deriveRhythm([
      { weekday: 6, twoHoursBlock: 22, activityCount: 40 },
      { weekday: 2, twoHoursBlock: 22, activityCount: 60 },
    ]);
    expect(rhythm?.persona).toBe('weekend-hackers');
  });

  test('labels late-night projects as night owls', () => {
    const rhythm = deriveRhythm([
      { weekday: 1, twoHoursBlock: 22, activityCount: 20 },
      { weekday: 2, twoHoursBlock: 0, activityCount: 20 },
      { weekday: 3, twoHoursBlock: 14, activityCount: 60 },
    ]);
    expect(rhythm?.persona).toBe('night-owls');
  });

  test('labels early-morning projects as early birds', () => {
    const rhythm = deriveRhythm([
      { weekday: 1, twoHoursBlock: 6, activityCount: 30 },
      { weekday: 2, twoHoursBlock: 12, activityCount: 70 },
    ]);
    expect(rhythm?.persona).toBe('early-birds');
  });
});

describe('toCompletedMonths', () => {
  const counts = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110, 5];

  test('stops at the last finished month while the year is in progress', () => {
    const months = toCompletedMonths(counts, new Date(Date.UTC(2026, 11, 3)));
    expect(months).toHaveLength(11);
    expect(months.at(-1)).toEqual({ month: 11, activityCount: 110 });
  });

  test('keeps the partial month in January, when no month has finished yet', () => {
    expect(toCompletedMonths(counts, new Date(Date.UTC(2026, 0, 20)))).toEqual([
      { month: 1, activityCount: 10 },
    ]);
  });

  test('returns all twelve months once the year is over', () => {
    expect(toCompletedMonths(counts, new Date(Date.UTC(2027, 1, 1)))).toHaveLength(12);
  });
});
