// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { formatNumberShort } from '~/components/shared/utils/formatter';
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { cachedBadgeLookup } from '~~/server/utils/badge';
import { logError } from '~~/server/utils/log';
import { requireProjectSlug } from '~~/server/utils/project-slug';
import type { ProjectTinybird } from '~~/types/project';

const lookup = cachedBadgeLookup('contributors', async (project: string) => {
  const res = await fetchFromTinybird<ProjectTinybird[]>('/v0/pipes/projects_list.json', {
    slug: project,
  });
  return res.data?.[0] ?? null;
});

export default defineEventHandler(async (event): Promise<void> => {
  const query = getQuery(event);
  const project = requireProjectSlug(query?.project);

  try {
    const row = await lookup(project);
    if (!row) {
      throw createError({ statusCode: 404, statusMessage: 'Project not found' });
    }
    const contributorCount = row.contributorCount;
    const label = encodeURIComponent('Contributors');
    const message = encodeURIComponent(formatNumberShort(contributorCount || 0));
    const url = `https://img.shields.io/static/v1?label=${label}&message=${message}&color=0094FF&logo=linuxfoundation&logoColor=white&style=flat`;

    return sendRedirect(event, url, 302);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number } | null)?.statusCode ?? 0;
    if (status >= 400 && status < 500) {
      throw error;
    }
    logError('badge/contributors', 'Failed to fetch contributors badge', error);
    throw createError({ statusCode: 500, statusMessage: 'Internal Server Error' });
  }
});
