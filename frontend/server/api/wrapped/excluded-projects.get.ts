// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchWrappedExcludedProjectSlugs } from '~~/server/data/tinybird/wrapped/wrapped-excluded-projects';

export default defineEventHandler(async (): Promise<string[]> => {
  try {
    return await fetchWrappedExcludedProjectSlugs();
  } catch (error: unknown) {
    console.error('Failed to fetch Wrapped excluded projects:', error);
    // An error status keeps the failure out of the route cache.
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch Wrapped excluded projects',
    });
  }
});
