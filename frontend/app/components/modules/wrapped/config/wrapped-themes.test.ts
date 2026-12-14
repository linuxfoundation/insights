// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

import {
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
