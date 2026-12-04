// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchWrappedFoundations } from '~~/server/data/tinybird/wrapped/foundations-wrapped';
import type { WrappedFoundation } from '~~/types/wrapped/wrapped.types';

export default defineEventHandler(async (): Promise<WrappedFoundation[]> => {
  try {
    return await fetchWrappedFoundations();
  } catch (error: unknown) {
    console.error('Failed to fetch Wrapped foundations:', error);
    // An error status keeps the failure out of the route cache; an empty list would be stored.
    throw createError({ statusCode: 500, statusMessage: 'Failed to fetch Wrapped foundations' });
  }
});
