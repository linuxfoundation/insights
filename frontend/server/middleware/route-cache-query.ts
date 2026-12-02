// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';

import { parsePaginationQuery } from '~~/server/utils/pagination';

export interface QuerySpec {
  // Query parameters the handler reads; everything else is dropped.
  keys?: string[];
  // Parameters the handler reads as a list; repeats are kept, in order.
  lists?: string[];
  pagination?: { defaultPageSize: number; maxPageSize: number };
}

const orgTimeseries: QuerySpec = {
  keys: ['project', 'organizationIds', 'startDate', 'endDate', 'granularity'],
};
const cncfCountry = ['countryCode', 'startDate', 'endDate'];
const page = (defaultPageSize: number, maxPageSize = 100) => ({ defaultPageSize, maxPageSize });

// Route-cached GET routes keyed on what their handler reads, so junk query parameters share one entry.
export const ROUTES: [RegExp, QuerySpec][] = [
  [/^\/api\/seo\/sitemap\/[^/]+$/, {}],
  [/^\/api\/search$/, { keys: ['query'] }],
  [/^\/api\/category$/, { keys: ['search', 'type'], pagination: page(30) }],
  [/^\/api\/ossindex\/categories$/, { keys: ['categoryGroupSlug', 'sort'] }],
  [
    /^\/api\/ossindex\/collections$/,
    { keys: ['categorySlug', 'categoryGroupId', 'sort'], pagination: page(10) },
  ],
  [/^\/api\/ossindex\/groups$/, { keys: ['type', 'sort'] }],
  [
    /^\/api\/leaderboard$/,
    { keys: ['maxRank', 'slug', 'search', 'collectionSlug'], pagination: page(20) },
  ],
  [/^\/api\/leaderboard\/[^/]+$/, { keys: ['search', 'collectionSlug'], pagination: page(20) }],
  [
    /^\/api\/organization\/(avg-merge-time|commit|contributors|maintainers|pr-opened)$/,
    orgTimeseries,
  ],
  [/^\/api\/organization\/metrics$/, { lists: ['slugs', 'organizationIds'], pagination: page(20) }],
  [/^\/api\/organization-page\/[^/]+\/projects$/, { keys: ['offset'] }],
  [/^\/api\/organization-page\/[^/]+(\/[^/]+)?$/, {}],
  [/^\/api\/report\/ai-code-tracker$/, { keys: ['startDate', 'endDate', 'granularity'] }],
  [
    /^\/api\/report\/cncf\/geo-distribution(-over-time)?$/,
    { keys: ['collection', 'startDate', 'endDate', 'granularity'] },
  ],
  [
    /^\/api\/report\/cncf\/country\/(comparison|timeseries)$/,
    { keys: [...cncfCountry, 'granularity'] },
  ],
  [/^\/api\/report\/cncf\/country\/(organizations|projects)$/, { keys: [...cncfCountry, 'limit'] }],
  [/^\/api\/report\/cncf\/country\/summary$/, { keys: cncfCountry }],
  [/^\/api\/report\/health-score-coverage\/(bands|lifecycle)$/, { keys: ['scope'] }],
  [/^\/api\/report\/(health-score-coverage|agentic-ai-momentum)\/[^/]+$/, {}],
];

export function canonicalQuery(params: URLSearchParams, spec: QuerySpec): string {
  const canonical = new URLSearchParams();
  for (const key of [...(spec.keys ?? []), ...(spec.lists ?? [])].sort()) {
    const values = params.getAll(key);
    const kept = spec.lists?.includes(key) ? [...new Set(values)] : values.slice(0, 1);
    kept.forEach((value) => canonical.append(key, value));
  }
  if (spec.pagination) {
    const parsed = parsePaginationQuery(Object.fromEntries(params), spec.pagination);
    if (params.has('page')) canonical.set('page', String(parsed.page));
    if (params.has('pageSize')) canonical.set('pageSize', String(parsed.pageSize));
  }
  canonical.sort();
  return canonical.toString();
}

export default defineEventHandler((event: H3Event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') return;

  const url = event.node.req.url ?? event.path;
  const queryStart = url.indexOf('?');
  const pathname = queryStart === -1 ? url : url.slice(0, queryStart);
  const spec = ROUTES.find(([pattern]) => pattern.test(pathname))?.[1];
  if (!spec) return;

  const query = canonicalQuery(new URLSearchParams(url.slice(pathname.length + 1)), spec);
  const canonicalUrl = query ? `${pathname}?${query}` : pathname;
  // Nitro keys the route cache on originalUrl, and handlers read the query from the event path.
  event.node.req.url = canonicalUrl;
  (event.node.req as { originalUrl?: string }).originalUrl = canonicalUrl;
  (event as unknown as { _path?: string })._path = canonicalUrl;
});
