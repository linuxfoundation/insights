// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

import {
  formatGrowthLine,
  formatSummaryCount,
  growthOverLastYear,
  projectGrowthOverLastYear,
} from './wrapped-themes';

describe('formatSummaryCount', () => {
  it('shows counts below 10,000 exactly, matching the slides that counted up to them', () => {
    expect(formatSummaryCount(0)).toBe('0');
    expect(formatSummaryCount(1429)).toBe('1,429');
    expect(formatSummaryCount(9999)).toBe('9,999');
  });

  it('shows counts of 10,000 and above in compact form', () => {
    expect(formatSummaryCount(10000)).toBe('10K');
    expect(formatSummaryCount(46210)).toBe('46K');
    expect(formatSummaryCount(5_412_000)).toBe('5.4M');
  });
});

describe('growthOverLastYear', () => {
  it('returns the rounded growth', () => {
    expect(growthOverLastYear(150, 100)).toBe(50);
  });

  it('leaves out growth that rounds to zero', () => {
    expect(growthOverLastYear(1004, 1000)).toBeNull();
  });

  it('leaves out a decline or no change', () => {
    expect(growthOverLastYear(80, 100)).toBeNull();
    expect(growthOverLastYear(100, 100)).toBeNull();
  });

  it('leaves out the comparison when there is no previous year to compare with', () => {
    expect(growthOverLastYear(150, 0)).toBeNull();
  });
});

describe('projectGrowthOverLastYear', () => {
  it('returns the growth of a project', () => {
    expect(projectGrowthOverLastYear('kubernetes', 150, 100)).toBe(50);
  });

  it('leaves out the comparison for a project that did not exist the year before', () => {
    expect(projectGrowthOverLastYear('ocudu', 87567, 15083)).toBeNull();
  });
});

describe('formatGrowthLine', () => {
  it('shows growth under 100% as a percentage', () => {
    expect(formatGrowthLine(29, 2026)).toBe("That's 29% more than in 2025.");
    expect(formatGrowthLine(99, 2026)).toBe("That's 99% more than in 2025.");
  });

  it('shows growth from 100% up as a multiple', () => {
    expect(formatGrowthLine(100, 2026)).toBe("That's 2× as many as in 2025.");
    expect(formatGrowthLine(805025, 2026)).toBe("That's 8,051× as many as in 2025.");
  });
});
