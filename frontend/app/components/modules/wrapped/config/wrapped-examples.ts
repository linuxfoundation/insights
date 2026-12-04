// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { LfxRoutes } from '~/components/shared/types/routes';
import type { EcosystemWrapped, WrappedTopProject } from '~~/types/wrapped/wrapped.types';

import { type WrappedThemeName, formatGrowth } from './wrapped-themes';

export interface WrappedExample {
  project: WrappedTopProject;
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

// Foundation collections offered on the discovery page; each opens /wrapped/foundation/<slug>.
export const POPULAR_WRAPPED_FOUNDATIONS = [
  { name: 'CNCF', slug: 'cncf' },
  { name: 'PyTorch Foundation', slug: 'pytorch' },
  { name: 'OpenJS Foundation', slug: 'ojsf' },
  { name: 'LF AI & Data', slug: 'lf-ai-foundation' },
  { name: 'OpenSSF', slug: 'openssf' },
  { name: 'FINOS', slug: 'finos' },
  { name: 'LF Energy', slug: 'lfenergy' },
  { name: 'Agentic AI Foundation', slug: 'agentic-ai-foundation-(aaif)' },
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
        project,
        label: ranking.label,
        stat: ranking.stat(project),
        theme: CARD_THEMES[examples.length % CARD_THEMES.length]!,
      });
    }
  }
  return examples;
}
