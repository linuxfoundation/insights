// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { defineEventHandler, send, setResponseHeaders, setResponseStatus } from 'h3';

import type { OrganizationProfile } from '~~/types/organization-page';

const COMPANY_PAGE_PATH = /^\/company\/([a-z0-9-]+)(\/[^?]*)?$/;
const SLUG = /^[a-z0-9-]+$/;

// An unmerge can take the redirect away again, so browsers re-check it after a day.
const REDIRECT_CACHE_CONTROL = 'max-age=86400';

async function findCanonicalSlug(orgSlug: string): Promise<string | undefined> {
  try {
    // The redis-cached organization-page API, so a page view adds no Tinybird query.
    const { canonicalSlug } = await $fetch<OrganizationProfile>(
      `/api/organization-page/${orgSlug}`,
    );
    return canonicalSlug && SLUG.test(canonicalSlug) ? canonicalSlug : undefined;
  } catch {
    return undefined;
  }
}

// Named to run after rate-limiter. A text/html response would get no-cache from html-cache-control,
// which runs earlier, so the redirect goes out without an HTML body.
export default defineEventHandler(async (event) => {
  const url = event.node.req.url || '';
  const queryStart = url.indexOf('?');
  const path = queryStart === -1 ? url : url.slice(0, queryStart);
  const query = queryStart === -1 ? '' : url.slice(queryStart + 1);
  const match = path.match(COMPANY_PAGE_PATH);
  if (!match) return;

  const [, orgSlug, subPath = ''] = match;
  const canonicalSlug = await findCanonicalSlug(orgSlug);
  if (!canonicalSlug || canonicalSlug === orgSlug) return;

  // A cached profile from before a rename back can point at a slug that now redirects here.
  if ((await findCanonicalSlug(canonicalSlug)) !== canonicalSlug) return;

  setResponseStatus(event, 301);
  setResponseHeaders(event, {
    location: `/company/${canonicalSlug}${subPath}${query ? `?${query}` : ''}`,
    'cache-control': REDIRECT_CACHE_CONTROL,
  });
  return send(event, '', 'text/plain');
});
