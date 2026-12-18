// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

export interface ReadQuery {
  // Single-value query parameters the handler reads.
  keys?: string[];
  // Parameters the handler reads as a list.
  lists?: string[];
  // [default, max] of parsePaginationQuery (page/pageSize) and parseLimitOffsetQuery (limit/offset).
  pagination?: [number, number];
  limitOffset?: [number, number];
}

// What each route-cached GET handler reads from its query; route-cache-query.test.ts keeps this exact.
export const ROUTE_QUERIES: Record<string, ReadQuery> = {
  '/api/category': { keys: ['search', 'type'], pagination: [30, 100] },
  '/api/leaderboard': {
    keys: ['collectionSlug', 'maxRank', 'search', 'slug'],
    pagination: [20, 100],
  },
  '/api/leaderboard/:type': { keys: ['collectionSlug', 'search'], pagination: [20, 100] },
  '/api/organization-page/:orgSlug': {},
  '/api/organization-page/:orgSlug/activity-timeseries': {},
  '/api/organization-page/:orgSlug/contributor-timeseries': {},
  '/api/organization-page/:orgSlug/contributors': {},
  '/api/organization-page/:orgSlug/kpis': {},
  '/api/organization-page/:orgSlug/projects': { keys: ['offset'] },
  '/api/organization/avg-merge-time': {
    keys: ['endDate', 'granularity', 'organizationIds', 'project', 'startDate'],
  },
  '/api/organization/commit': {
    keys: ['endDate', 'granularity', 'organizationIds', 'project', 'startDate'],
  },
  '/api/organization/contributors': {
    keys: ['endDate', 'granularity', 'organizationIds', 'project', 'startDate'],
  },
  '/api/organization/maintainers': {
    keys: ['endDate', 'granularity', 'organizationIds', 'project', 'startDate'],
  },
  '/api/organization/metrics': { lists: ['organizationIds', 'slugs'], pagination: [20, 100] },
  '/api/organization/pr-opened': {
    keys: ['endDate', 'granularity', 'organizationIds', 'project', 'startDate'],
  },
  '/api/ossindex/categories': { keys: ['categoryGroupSlug', 'sort'] },
  '/api/ossindex/collections': {
    keys: ['categoryGroupId', 'categorySlug', 'sort'],
    pagination: [10, 100],
  },
  '/api/ossindex/groups': { keys: ['sort', 'type'] },
  '/api/project/:slug': {},
  '/api/project/:slug/docs-readiness/checks': {},
  '/api/project/:slug/docs-readiness/correction-context': {},
  '/api/project/:slug/docs-readiness/history': {},
  '/api/project/:slug/docs-readiness/summary': {},
  '/api/project/:slug/insights': {},
  '/api/project/:slug/overview/associated-organization': {},
  '/api/project/:slug/overview/health-score': { keys: ['endDate', 'startDate'], lists: ['repos'] },
  '/api/project/:slug/overview/health-score-breakdown': { lists: ['repos'] },
  '/api/project/:slug/overview/health-score-impact': {},
  '/api/project/:slug/overview/health-score-overview': { lists: ['repos'] },
  '/api/project/:slug/overview/health-score-v2': { lists: ['repos'] },
  '/api/project/:slug/security/assessment': { lists: ['repos'] },
  '/api/report/agentic-ai-momentum/glance': {},
  '/api/report/agentic-ai-momentum/projects': {},
  '/api/report/ai-code-tracker': { keys: ['endDate', 'granularity', 'startDate'] },
  '/api/report/cncf/country/comparison': {
    keys: ['countryCode', 'endDate', 'granularity', 'startDate'],
  },
  '/api/report/cncf/country/organizations': {
    keys: ['countryCode', 'endDate', 'limit', 'startDate'],
  },
  '/api/report/cncf/country/projects': { keys: ['countryCode', 'endDate', 'limit', 'startDate'] },
  '/api/report/cncf/country/summary': { keys: ['countryCode', 'endDate', 'startDate'] },
  '/api/report/cncf/country/timeseries': {
    keys: ['countryCode', 'endDate', 'granularity', 'startDate'],
  },
  '/api/report/cncf/geo-distribution': { keys: ['collection', 'endDate', 'startDate'] },
  '/api/report/cncf/geo-distribution-over-time': {
    keys: ['collection', 'endDate', 'granularity', 'startDate'],
  },
  '/api/report/health-score-coverage/bands': { keys: ['scope'] },
  '/api/report/health-score-coverage/category-coverage': {},
  '/api/report/health-score-coverage/category-maximum': {},
  '/api/report/health-score-coverage/github-security': {},
  '/api/report/health-score-coverage/glance': {},
  '/api/report/health-score-coverage/lifecycle': { keys: ['scope'] },
  '/api/report/health-score-coverage/signal-availability-lf': {},
  '/api/report/health-score-coverage/signal-scores': {},
  '/api/search': { keys: ['excludeFoundationProjects', 'projectLimit', 'query'] },
  '/api/seo/sitemap/blog': {},
  '/api/seo/sitemap/collections': {},
  '/api/seo/sitemap/docs': {},
  '/api/seo/sitemap/leaderboards': {},
  '/api/seo/sitemap/oss-index-categories': {},
  '/api/seo/sitemap/oss-index-groups': {},
  '/api/seo/sitemap/projects': {},
  '/api/seo/sitemap/static': {},
  '/api/widget/contributors/active-contributors': {
    keys: [
      'collectionSlug',
      'endDate',
      'granularity',
      'includeCodeContributions',
      'includeCollaborations',
      'project',
      'startDate',
    ],
    lists: ['repos'],
  },
  '/api/widget/contributors/active-organizations': {
    keys: [
      'collectionSlug',
      'endDate',
      'granularity',
      'includeCodeContributions',
      'includeCollaborations',
      'project',
      'startDate',
    ],
    lists: ['repos'],
  },
  '/api/widget/contributors/activity-types': {
    keys: [
      'collectionSlug',
      'includeCodeContributions',
      'includeCollaborations',
      'includeOtherContributions',
      'project',
    ],
    lists: ['repos'],
  },
  '/api/widget/contributors/contributor-dependency': {
    keys: [
      'activityType',
      'collectionSlug',
      'endDate',
      'includeCodeContributions',
      'includeCollaborations',
      'platform',
      'project',
      'startDate',
    ],
    lists: ['repos'],
  },
  '/api/widget/contributors/contributor-leaderboard': {
    keys: [
      'activityType',
      'collectionSlug',
      'endDate',
      'includeCodeContributions',
      'includeCollaborations',
      'platform',
      'project',
      'startDate',
    ],
    lists: ['repos'],
    limitOffset: [10, 100],
  },
  '/api/widget/contributors/geographical-distribution': {
    keys: ['activityType', 'collectionSlug', 'endDate', 'platform', 'project', 'startDate', 'type'],
    lists: ['repos'],
  },
  '/api/widget/contributors/organization-dependency': {
    keys: [
      'activityType',
      'collectionSlug',
      'endDate',
      'includeCodeContributions',
      'includeCollaborations',
      'platform',
      'project',
      'startDate',
    ],
    lists: ['repos'],
  },
  '/api/widget/contributors/organization-leaderboard': {
    keys: [
      'activityType',
      'collectionSlug',
      'endDate',
      'includeCodeContributions',
      'includeCollaborations',
      'platform',
      'project',
      'startDate',
    ],
    lists: ['repos'],
    limitOffset: [10, 100],
  },
  '/api/widget/contributors/retention': {
    keys: [
      'activityType',
      'collectionSlug',
      'endDate',
      'granularity',
      'includeCodeContributions',
      'includeCollaborations',
      'project',
      'startDate',
      'type',
    ],
    lists: ['repos'],
  },
  '/api/widget/development/active-days': {
    keys: ['collectionSlug', 'endDate', 'granularity', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/development/code-review-engagement': {
    keys: ['collectionSlug', 'endDate', 'granularity', 'metric', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/development/commit-activities': {
    keys: [
      'activityType',
      'collectionSlug',
      'countType',
      'endDate',
      'granularity',
      'project',
      'startDate',
    ],
    lists: ['repos'],
  },
  '/api/widget/development/contribution-outside': {
    keys: [
      'collectionSlug',
      'endDate',
      'includeCodeContributions',
      'includeCollaborations',
      'project',
      'startDate',
    ],
    lists: ['repos'],
  },
  '/api/widget/development/issues-resolution': {
    keys: ['collectionSlug', 'endDate', 'granularity', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/development/median-time-to-close': {
    keys: ['collectionSlug', 'endDate', 'granularity', 'platform', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/development/median-time-to-review': {
    keys: ['collectionSlug', 'endDate', 'granularity', 'platform', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/development/merge-lead-time': {
    keys: ['collectionSlug', 'endDate', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/development/patchsets-per-review': {
    keys: ['collectionSlug', 'dataType', 'endDate', 'granularity', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/development/pull-requests': {
    keys: ['collectionSlug', 'endDate', 'granularity', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/development/review-efficiency': {
    keys: ['collectionSlug', 'endDate', 'granularity', 'platform', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/development/review-time-by-pr-size': {
    keys: ['collectionSlug', 'endDate', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/popularity/forks': {
    keys: [
      'activityType',
      'collectionSlug',
      'countType',
      'endDate',
      'granularity',
      'project',
      'startDate',
    ],
    lists: ['repos'],
  },
  '/api/widget/popularity/mailing-lists-messages': {
    keys: [
      'activityType',
      'collectionSlug',
      'countType',
      'endDate',
      'granularity',
      'project',
      'startDate',
    ],
    lists: ['repos'],
  },
  '/api/widget/popularity/package-downloads': {
    keys: ['collectionSlug', 'ecosystem', 'endDate', 'granularity', 'name', 'project', 'startDate'],
    lists: ['repos'],
  },
  '/api/widget/popularity/packages': {
    keys: ['collectionSlug', 'project', 'search'],
    lists: ['repos'],
  },
  '/api/widget/popularity/search-queries': {
    keys: ['collectionSlug', 'endDate', 'project', 'startDate'],
  },
  '/api/widget/popularity/stars': {
    keys: [
      'activityType',
      'collectionSlug',
      'countType',
      'endDate',
      'granularity',
      'project',
      'startDate',
    ],
    lists: ['repos'],
  },
  '/api/wrapped/ecosystem': {},
  '/api/wrapped/project/:slug': {},
  '/api/wrapped/foundation/:slug': {},
  '/api/wrapped/foundations': {},
  '/api/wrapped/excluded-projects': {},
};
