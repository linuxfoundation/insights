// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

import type {
  EcosystemWrapped,
  WrappedFoundation,
  WrappedTopProject,
} from '~~/types/wrapped/wrapped.types';

import {
  FEATURED_WRAPPED_FOUNDATIONS,
  buildFoundationCards,
  buildWrappedExamples,
  searchWrappedFoundations,
} from './wrapped-examples';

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

    expect(examples.map((example) => example.slug)).toEqual(['a', 'c', 'd', 'b']);
    expect(examples[0]!.to).toEqual({ name: 'wrapped-slug', params: { slug: 'a' } });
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

const foundation = (slug: string, name: string, activityCount: number): WrappedFoundation => ({
  name,
  slug,
  logoUrl: '',
  activityCount,
  contributorCount: 10,
  activeProjectCount: 1,
});

const foundations = [
  foundation('tlf', 'The Linux Foundation', 9000),
  foundation('cncf', 'Cloud Native Computing Foundation (CNCF)', 4000),
  foundation('lfeurope', 'Linux Foundation Europe', 300),
  foundation('hpsf', 'High Performance Software Foundation (HPSF)', 200),
];

describe('buildFoundationCards', () => {
  it('shows every featured foundation without numbers until the list has loaded', () => {
    const cards = buildFoundationCards();

    expect(cards).toHaveLength(FEATURED_WRAPPED_FOUNDATIONS.length);
    expect(cards[0]).toMatchObject({
      name: 'The Linux Foundation',
      label: 'Foundation',
      stat: '',
      logoUrl: null,
    });
  });

  it('adds the numbers and drops featured foundations without a story', () => {
    const cards = buildFoundationCards(foundations);

    expect(cards.map((card) => card.slug)).toEqual(['tlf', 'cncf']);
    expect(cards[0]).toMatchObject({
      label: '1 project',
      stat: '9,000 contributions',
      to: { name: 'wrapped-linux-foundation' },
    });
    expect(cards[1]).toMatchObject({
      name: 'CNCF',
      to: { name: 'wrapped-foundation-slug', params: { slug: 'cncf' } },
    });
  });
});

describe('searchWrappedFoundations', () => {
  it('matches the name or the slug, ignoring case', () => {
    expect(searchWrappedFoundations(foundations, 'CNCF').map(({ slug }) => slug)).toEqual(['cncf']);
    expect(searchWrappedFoundations(foundations, 'lfeu').map(({ slug }) => slug)).toEqual([
      'lfeurope',
    ]);
  });

  it('keeps the busiest-first order and stops at the limit', () => {
    expect(searchWrappedFoundations(foundations, 'foundation', 2).map(({ slug }) => slug)).toEqual([
      'tlf',
      'cncf',
    ]);
  });

  it('returns nothing for an empty query', () => {
    expect(searchWrappedFoundations(foundations, '  ')).toEqual([]);
  });
});
