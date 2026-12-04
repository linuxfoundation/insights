// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { RouteLocationRaw } from 'vue-router';

import { LfxRoutes } from '~/components/shared/types/routes';
import type {
  EcosystemWrapped,
  WrappedFoundation,
  WrappedTopProject,
} from '~~/types/wrapped/wrapped.types';

import { type WrappedThemeName, formatGrowth } from './wrapped-themes';

// One card on the discovery page; it opens the Wrapped story of a project or a foundation.
export interface WrappedExample {
  name: string;
  slug: string;
  // An empty string shows the placeholder avatar; null leaves the avatar out.
  logoUrl: string | null;
  to: RouteLocationRaw;
  label: string;
  stat: string;
  theme: WrappedThemeName;
}

// Well-known projects offered as one-click starting points under the search box.
export const POPULAR_WRAPPED_PROJECTS = [
  { name: 'Kubernetes', slug: 'k8s' },
  { name: 'Linux Kernel', slug: 'korg' },
  { name: 'PyTorch', slug: 'ptproject' },
  { name: 'OpenTelemetry', slug: 'opentelemetry' },
  { name: 'Envoy', slug: 'envoy' },
];

export const LINUX_FOUNDATION_COLLECTION_SLUG = 'tlf';

// The Linux Foundation story has its own short URL, /wrapped/linux-foundation.
export const foundationWrappedRoute = (slug: string) =>
  slug === LINUX_FOUNDATION_COLLECTION_SLUG
    ? { name: LfxRoutes.WRAPPED_LINUX_FOUNDATION }
    : { name: LfxRoutes.WRAPPED_FOUNDATION, params: { slug } };

// Foundation collections shown as cards on the discovery page, under short display names.
// Search covers every foundation with a story, not only these.
export const FEATURED_WRAPPED_FOUNDATIONS = [
  { name: 'The Linux Foundation', slug: LINUX_FOUNDATION_COLLECTION_SLUG },
  { name: 'CNCF', slug: 'cncf' },
  { name: 'PyTorch Foundation', slug: 'pytorch' },
  { name: 'OpenJS Foundation', slug: 'ojsf' },
  { name: 'LF AI & Data', slug: 'lf-ai-foundation' },
  { name: 'OpenSSF', slug: 'openssf' },
  { name: 'FINOS', slug: 'finos' },
  { name: 'LF Energy', slug: 'lfenergy' },
  { name: 'Agentic AI Foundation', slug: 'agentic-ai-foundation-(aaif)' },
  { name: 'LF Decentralized Trust', slug: 'lf-decentralized-trust' },
  { name: 'Open Mainframe Project', slug: 'open-mainframe-project' },
  { name: 'Academy Software Foundation', slug: 'academy-software-foundation' },
];

const CARD_THEMES: WrappedThemeName[] = ['violet', 'amber', 'emerald', 'sky', 'rose', 'night'];

const count = (value: number) => Math.round(value).toLocaleString('en-US');

// Takes one project per ranking in turn, so the cards mix reasons instead of repeating the same leaders.
export function buildWrappedExamples(data: EcosystemWrapped, limit = 8): WrappedExample[] {
  const { activity, newContributors, growth, contributors } = data.topProjects;
  const rankings: {
    projects: WrappedTopProject[];
    label: string;
    stat: (project: WrappedTopProject) => string;
  }[] = [
    {
      projects: activity,
      label: 'Among the busiest',
      stat: (project) => `${count(project.value)} contributions`,
    },
    {
      projects: newContributors,
      label: 'Where first-timers landed',
      stat: (project) => `${count(project.value)} new contributors`,
    },
    {
      projects: growth,
      label: 'Fastest growing',
      stat: (project) => formatGrowth(project.value, data.year),
    },
    {
      projects: contributors,
      label: 'Most contributors',
      stat: (project) => `${count(project.value)} contributors`,
    },
  ];

  const seen = new Set<string>();
  const examples: WrappedExample[] = [];
  const longest = Math.max(0, ...rankings.map((ranking) => ranking.projects.length));

  for (let position = 0; position < longest; position += 1) {
    for (const ranking of rankings) {
      // A ranking whose pick is already shown offers its next unseen project instead.
      const project = ranking.projects
        .slice(position)
        .find((candidate) => !seen.has(candidate.slug));
      if (!project) continue;
      if (examples.length >= limit) return examples;
      seen.add(project.slug);
      examples.push({
        name: project.name,
        slug: project.slug,
        logoUrl: project.logoUrl,
        to: { name: LfxRoutes.WRAPPED_PROJECT, params: { slug: project.slug } },
        label: ranking.label,
        stat: ranking.stat(project),
        theme: CARD_THEMES[examples.length % CARD_THEMES.length]!,
      });
    }
  }
  return examples;
}

const plural = (value: number, noun: string) => `${count(value)} ${noun}${value === 1 ? '' : 's'}`;

// Cards for the featured foundations. Before the list of stories has loaded the cards carry no
// numbers; once it has, a featured foundation without a story is left out.
export function buildFoundationCards(foundations?: WrappedFoundation[]): WrappedExample[] {
  const bySlug = new Map((foundations || []).map((foundation) => [foundation.slug, foundation]));
  return FEATURED_WRAPPED_FOUNDATIONS.filter(({ slug }) => !foundations || bySlug.has(slug)).map(
    ({ name, slug }, position) => {
      const foundation = bySlug.get(slug);
      return {
        name,
        slug,
        // Collections rarely have a logo, and a row of placeholder avatars says nothing.
        logoUrl: foundation?.logoUrl || null,
        to: foundationWrappedRoute(slug),
        label: foundation ? plural(foundation.activeProjectCount, 'project') : 'Foundation',
        stat: foundation ? plural(foundation.activityCount, 'contribution') : '',
        theme: CARD_THEMES[position % CARD_THEMES.length]!,
      };
    },
  );
}

// Foundations whose name or slug contains the query; the list arrives busiest first and keeps that order.
export function searchWrappedFoundations(
  foundations: WrappedFoundation[],
  query: string,
  limit = 3,
): WrappedFoundation[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  return foundations
    .filter(
      ({ name, slug }) =>
        name.toLowerCase().includes(needle) || slug.toLowerCase().includes(needle),
    )
    .slice(0, limit);
}
