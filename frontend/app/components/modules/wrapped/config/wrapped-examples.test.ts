// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

import type { EcosystemWrapped, WrappedTopProject } from '~~/types/wrapped/wrapped.types';

import { buildWrappedExamples } from './wrapped-examples';

const project = (slug: string, value: number): WrappedTopProject => ({
  name: slug.toUpperCase(),
  slug,
  logoUrl: '',
  value,
  previousValue: 0,
});

const ecosystem = (topProjects: Partial<EcosystemWrapped['topProjects']>): EcosystemWrapped =>
  ({
    year: 2026,
    topProjects: {
      activity: [],
      contributors: [],
      newContributors: [],
      growth: [],
      ...topProjects,
    },
  }) as EcosystemWrapped;

describe('buildWrappedExamples', () => {
  it('shows each project once and mixes the rankings', () => {
    const examples = buildWrappedExamples(
      ecosystem({
        activity: [project('a', 1200), project('b', 900)],
        newContributors: [project('a', 50), project('c', 40)],
        growth: [project('a', 12.4), project('d', 0.5)],
        contributors: [project('b', 300), project('a', 200)],
      }),
    );

    expect(examples.map((example) => example.project.slug)).toEqual(['a', 'c', 'd', 'b']);
    expect(examples.map((example) => example.stat)).toEqual([
      '1,200 contributions',
      '40 new contributors',
      '+50% contributions vs 2025',
      '300 contributors',
    ]);
  });

  it('stops at the limit', () => {
    const activity = Array.from({ length: 5 }, (_, index) => project(`p${index}`, 100 - index));
    expect(buildWrappedExamples(ecosystem({ activity }), 3)).toHaveLength(3);
  });

  it('returns nothing when no ranking has projects', () => {
    expect(buildWrappedExamples(ecosystem({}))).toEqual([]);
  });
});
