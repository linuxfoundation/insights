// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { isWrappedExcludedProject } from '~~/config/wrapped-excluded-projects';
import { fetchProjectWrapped } from '~~/server/data/tinybird/wrapped/project-wrapped';
import { fetchWrappedExcludedProjectSlugs } from '~~/server/data/tinybird/wrapped/wrapped-excluded-projects';
import { isClientError } from '~~/server/utils/common';
import { requireProjectSlug } from '~~/server/utils/project-slug';
import type { ProjectWrapped } from '~~/types/wrapped/wrapped.types';

export default defineEventHandler(async (event): Promise<ProjectWrapped> => {
  const slug = requireProjectSlug(getRouterParam(event, 'slug'));

  // A failed list lookup falls back to the static list so every other story keeps loading.
  const excluded = await fetchWrappedExcludedProjectSlugs().catch((error: unknown) => {
    console.error('Failed to fetch Wrapped excluded projects:', error);
    return null;
  });

  try {
    if (excluded ? excluded.includes(slug.toLowerCase()) : isWrappedExcludedProject(slug)) {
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
