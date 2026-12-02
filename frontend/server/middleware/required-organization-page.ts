// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';

const PREFIX = '/api/organization-page/';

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
    getKey: (orgSlug: string) => orgSlug,
    validate: (entry) => entry.value === true,
  },
);

// Decoded like the router does, so an encoded prefix can't skip the check.
const decodedPath = (path: string): string => {
  try {
    return decodeURIComponent(path.split('?')[0]!);
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid path' });
  }
};

// Sorts after rate-limiter.ts; 404s an unknown company before the route cache stores it.
export default defineEventHandler(async (event) => {
  const path = decodedPath(event.path);
  if (!path.startsWith(PREFIX)) {
    return;
  }

  const orgSlug = path.slice(PREFIX.length).split('/')[0];
  if (orgSlug && !(await organizationExists(orgSlug))) {
    throw createError({ statusCode: 404, statusMessage: 'Company not found' });
  }
});
