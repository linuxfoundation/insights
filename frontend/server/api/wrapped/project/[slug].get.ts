// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchProjectWrapped } from '~~/server/data/tinybird/wrapped/project-wrapped';
import { isClientError } from '~~/server/utils/common';
import type { ProjectWrapped } from '~~/types/wrapped/wrapped.types';

export default defineEventHandler(async (event): Promise<ProjectWrapped> => {
  const slug = getRouterParam(event, 'slug');
  if (!slug) {
    throw createError({ statusCode: 400, statusMessage: 'Missing project slug' });
  }

  try {
    const wrapped = await fetchProjectWrapped(slug);
    if (!wrapped) {
      throw createError({ statusCode: 404, statusMessage: 'No Wrapped data for this project' });
    }
    return wrapped;
  } catch (error: unknown) {
    if (isClientError(error)) {
      throw error;
    }
    console.error('Failed to fetch project Wrapped:', error);
    throw createError({ statusCode: 500, statusMessage: 'Failed to fetch Wrapped data' });
  }
});
