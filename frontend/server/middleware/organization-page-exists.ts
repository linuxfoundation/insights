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

const slugFromPath = (rest: string): string => {
  try {
    return decodeURIComponent(rest.split(/[/?]/)[0] ?? '');
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid company slug' });
  }
};

// Runs before the route cache, so an unknown company slug gets a 404 instead of a cached empty answer.
export default defineEventHandler(async (event) => {
  if (!event.path.startsWith(PREFIX)) {
    return;
  }

  const orgSlug = slugFromPath(event.path.slice(PREFIX.length));
  if (orgSlug && !(await organizationExists(orgSlug))) {
    throw createError({ statusCode: 404, statusMessage: 'Company not found' });
  }
});
