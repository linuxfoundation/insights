// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import type { Pool } from 'pg';

import { CommunityCollectionRepository } from '~~/server/repo/communityCollection.repo';
import { invalidateRouteCache } from '~~/server/utils/cache';
import { getOptionalUser } from '~~/server/utils/jwt';

// Throws 404 unless the collection is public or owned by the signed-in user.
export async function assertCollectionVisible(event: H3Event, slug: string): Promise<void> {
  const cmDbPool = event.context.cmDbPool as Pool | undefined;
  if (!cmDbPool) {
    throw createError({ statusCode: 503, statusMessage: 'Database not available' });
  }

  const user = await getOptionalUser(event);
  const visible = await new CommunityCollectionRepository(cmDbPool).isVisibleBySlug(
    slug,
    user?.sub ?? null,
  );

  if (!visible) {
    throw createError({ statusCode: 404, statusMessage: 'Collection not found' });
  }
}

// Cache key prefix of the /api/project list handler (see its getKey).
export const PROJECT_LIST_CACHE_KEY = 'projectlistcache';

// Route-cache key prefixes of cached routes that filter by or list collection slugs.
const COLLECTION_FILTERED_ROUTE_KEYS = [
  'apileaderboard',
  PROJECT_LIST_CACHE_KEY,
  'apiseositemapcol',
  '__sitemap__colle',
];

// Drops cached collection-filtered responses once a collection is hidden or deleted.
export async function invalidateCollectionFilteredCaches(): Promise<void> {
  await invalidateRouteCache(COLLECTION_FILTERED_ROUTE_KEYS);
}
