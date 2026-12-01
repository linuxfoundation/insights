// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { CommunityCollectionRepository } from '~~/server/repo/communityCollection.repo';
import { getCMDbPool } from '~~/server/utils/db';

// Read from Postgres because the Tinybird collections pipe also returns private collections.
export default defineSitemapEventHandler(async () => {
  if (!useRuntimeConfig().cmDbEnabled) {
    throw createError({ statusCode: 503, statusMessage: 'Database not available' });
  }
  const slugs = await new CommunityCollectionRepository(getCMDbPool()).findPublicSlugs();
  return slugs.map((slug) => ({
    loc: `/collection/details/${slug}`,
  }));
});
