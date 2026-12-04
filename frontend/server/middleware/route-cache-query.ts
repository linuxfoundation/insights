// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';

import { parseLimitOffsetQuery, parsePaginationQuery } from '~~/server/utils/pagination';
import { ROUTE_QUERIES, type ReadQuery } from '~~/server/utils/route-cache-queries';

type Query = Record<string, string | string[] | undefined>;

const ROUTES = Object.entries(ROUTE_QUERIES).map(
  ([route, spec]) =>
    [new RegExp(`^${route.replace(/:\w+/g, '[^/]+')}$`), spec] as [RegExp, ReadQuery],
);

const single = (query: Query, key: string): string | undefined => {
  const value = query[key];
  if (Array.isArray(value)) {
    throw createError({ statusCode: 400, statusMessage: `${key} must be a single value` });
  }
  return value;
};

// The handler's own parsed query reduced to what it reads, so equal requests share one key.
export function canonicalQuery(query: Query, spec: ReadQuery): string {
  const canonical = new URLSearchParams();
  for (const key of spec.keys ?? []) {
    const value = single(query, key);
    if (value !== undefined) canonical.set(key, value);
  }
  for (const key of spec.lists ?? []) {
    // Kept as sent: handlers tell `repos=` apart from `repos=&repos=`.
    const values = query[key] === undefined ? [] : ([query[key]].flat() as string[]);
    values.forEach((value) => canonical.append(key, value));
  }
  if (spec.pagination) {
    const [defaultPageSize, maxPageSize] = spec.pagination;
    const page = { page: single(query, 'page'), pageSize: single(query, 'pageSize') };
    const parsed = parsePaginationQuery(page, { defaultPageSize, maxPageSize });
    if (page.page !== undefined) canonical.set('page', String(parsed.page));
    if (page.pageSize !== undefined) canonical.set('pageSize', String(parsed.pageSize));
  }
  if (spec.limitOffset) {
    const [defaultLimit, maxLimit] = spec.limitOffset;
    const range = { limit: single(query, 'limit'), offset: single(query, 'offset') };
    const parsed = parseLimitOffsetQuery(range, { defaultLimit, maxLimit });
    if (range.limit !== undefined) canonical.set('limit', String(parsed.limit));
    if (range.offset !== undefined) canonical.set('offset', String(parsed.offset));
  }
  canonical.sort();
  return canonical.toString();
}

const TRACKING_PARAM =
  /^(utm_.+|_hsenc|_hsmi|__hstc|__hssc|__hsfp|hsCtaTracking|gclid|gbraid|wbraid|dclid|_ga|_gl|fbclid|msclkid|mc_cid|mc_eid|li_fat_id|ttclid|twclid|igshid|yclid)$/;

// Campaign links carry a unique token per recipient, so pages drop them from the cache key.
function stripTrackingParams(event: H3Event) {
  const [path, search] = event.path.split('?');
  if (!search) return;
  const params = [...new URLSearchParams(search)];
  const kept = params.filter(([key]) => !TRACKING_PARAM.test(key));
  if (kept.length === params.length) return;
  const query = new URLSearchParams(kept).toString();
  (event.node.req as { originalUrl?: string }).originalUrl = query ? `${path}?${query}` : path;
}

// Runs before the route cache; Nitro keys it on originalUrl, the only URL field h3 keeps across layers.
export default defineEventHandler((event: H3Event) => {
  if (event.method !== 'GET' && event.method !== 'HEAD') return;

  const rawPath = event.path.split('?')[0]!;
  let pathname: string;
  try {
    pathname = decodeURI(rawPath).replace(/(.)\/+$/, '$1');
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid path' });
  }
  const spec = ROUTES.find(([pattern]) => pattern.test(pathname))?.[1];
  if (!spec) {
    if (!pathname.startsWith('/api/')) stripTrackingParams(event);
    return;
  }

  const query = canonicalQuery(getQuery(event) as Query, spec);
  (event.node.req as { originalUrl?: string }).originalUrl = query
    ? `${pathname}?${query}`
    : pathname;
});
