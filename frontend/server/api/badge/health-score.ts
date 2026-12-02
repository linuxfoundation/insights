// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { getHealthScoreV2Config, isPartialHealthScore } from '~~/config/trust-score';
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { cachedBadgeLookup } from '~~/server/utils/badge';
import { logError } from '~~/server/utils/log';
import { requireProjectSlug } from '~~/server/utils/project-slug';
import type { ProjectInsightsTinybird } from '~~/types/project';

const lookup = cachedBadgeLookup('health-score', async (project: string) => {
  const res = await fetchFromTinybird<ProjectInsightsTinybird[]>(
    '/v0/pipes/project_insights.json',
    { slug: project },
  );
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
    const { healthLabel, healthMaxScore, healthScoreV2 } = row;
    const isPartial = isPartialHealthScore(healthMaxScore);
    const config = getHealthScoreV2Config(healthLabel, isPartial);
    const message = encodeURIComponent(
      isPartial ? `${config.label} (${healthScoreV2}/${healthMaxScore})` : config.label,
    );
    const label = encodeURIComponent('Health Score');
    const color = config.ghBadgeColor.replace('#', '');
    const url = `https://img.shields.io/static/v1?label=${label}&message=${message}&color=${color}&logo=linuxfoundation&logoColor=white&style=flat`;

    return sendRedirect(event, url, 302);
  } catch (error: unknown) {
    const status = (error as { statusCode?: number } | null)?.statusCode ?? 0;
    if (status >= 400 && status < 500) {
      throw error;
    }
    logError('badge/health-score', 'Failed to fetch health score badge', error);
    throw createError({ statusCode: 500, statusMessage: 'Internal Server Error' });
  }
});
