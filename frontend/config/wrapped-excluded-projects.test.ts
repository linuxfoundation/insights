// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

import { isWrappedExcludedProject } from './wrapped-excluded-projects';

describe('isWrappedExcludedProject', () => {
  it('excludes overture, whatever the case of the slug in the URL', () => {
    expect(isWrappedExcludedProject('overture')).toBe(true);
    expect(isWrappedExcludedProject('Overture')).toBe(true);
  });

  it('keeps every other project', () => {
    expect(isWrappedExcludedProject('k8s')).toBe(false);
    expect(isWrappedExcludedProject('overture-maps')).toBe(false);
  });
});
