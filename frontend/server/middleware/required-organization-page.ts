// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';

import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';

// Only hits are cached, so made-up slugs add no keys.
const organizationExists = defineCachedFunction(
  async (orgSlug: string) => {
    const res = await fetchFromTinybird<unknown[]>('/v0/pipes/org_page_profile.json', { orgSlug });
    return !!res.data?.length;
  },
  {
    name: 'organization-page-exists',
    base: 'redis',
    maxAge: 3600,
    swr: false,
    // Hashed, since Nitro strips punctuation from keys and google-cloud would match googlecloud.
    getKey: (orgSlug: string) => createHash('sha256').update(orgSlug).digest('hex'),
    validate: (entry) => entry.value === true,
  },
);

// Segments are split before decoding, as the router does, so `%2F` can't move the slug.
const decodeSegment = (segment: string): string => {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid path' });
  }
};

// Sorts after rate-limiter.ts; 404s an unknown company before the route cache stores it.
export default defineEventHandler(async (event) => {
  const rawPath = event.path.split('?')[0]!;
  const [, api, route, slug] = rawPath.split('/').map(decodeSegment);
  if (api !== 'api' || route !== 'organization-page' || slug === undefined) {
    return;
  }
  // Only the plain GET/HEAD form shares the organization-page rate-limit bucket.
  if (!rawPath.toLowerCase().startsWith('/api/organization-page/')) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid path' });
  }
  if (event.method !== 'GET' && event.method !== 'HEAD') {
    return;
  }

  let exists: boolean;
  try {
    exists = !!slug && (await organizationExists(slug));
  } catch (error) {
    // A Tinybird outage shouldn't block pages the route cache can still answer.
    console.warn('organization-page existence check failed', error);
    return;
  }
  if (!exists) {
    throw createError({ statusCode: 404, statusMessage: 'Company not found' });
  }
});
