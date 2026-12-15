// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchProjectWrapped } from '~~/server/data/tinybird/wrapped/project-wrapped';
import { fetchWrappedExcludedProjectSlugs } from '~~/server/data/tinybird/wrapped/wrapped-excluded-projects';
import { isClientError } from '~~/server/utils/common';
import { requireProjectSlug } from '~~/server/utils/project-slug';
import type { ProjectWrapped } from '~~/types/wrapped/wrapped.types';

export default defineEventHandler(async (event): Promise<ProjectWrapped> => {
  const slug = requireProjectSlug(getRouterParam(event, 'slug'));

  try {
    if ((await fetchWrappedExcludedProjectSlugs()).includes(slug.toLowerCase())) {
      throw createError({ statusCode: 404, statusMessage: 'No Wrapped data for this project' });
    }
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
