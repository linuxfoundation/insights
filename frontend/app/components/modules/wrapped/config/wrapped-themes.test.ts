// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

import { growthOverLastYear } from './wrapped-themes';

describe('growthOverLastYear', () => {
  it('returns the rounded growth for something that started before last year', () => {
    expect(growthOverLastYear(150, 100, 2026, 2024)).toBe(50);
    expect(growthOverLastYear(150, 100, 2026, 1991)).toBe(50);
  });

  it('leaves out a decline or no change', () => {
    expect(growthOverLastYear(80, 100, 2026, 2020)).toBeNull();
    expect(growthOverLastYear(100, 100, 2026, 2020)).toBeNull();
  });

  it('leaves out anything that started last year or this year', () => {
    expect(growthOverLastYear(900, 100, 2026, 2025)).toBeNull();
    expect(growthOverLastYear(900, 0, 2026, 2026)).toBeNull();
  });

  it('leaves out the comparison when the first contribution year is unknown', () => {
    expect(growthOverLastYear(150, 100, 2026, null)).toBeNull();
  });

  it('leaves out the comparison when there is no previous year to compare with', () => {
    expect(growthOverLastYear(150, 0, 2026, 2020)).toBeNull();
  });
});
