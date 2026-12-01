// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { DateTime } from 'luxon';

import { ActivityTypes, ActivityPlatforms } from '@lfx-insights/types';
import { createDataSource } from '~~/server/data/data-sources';
import type { OrganizationsLeaderboardFilter } from '~~/server/data/types';
import { getBooleanQueryParam, getWidgetScope } from '~~/server/utils/common';
import { parseLimitOffsetQuery } from '~~/server/utils/pagination';

/**
 * Frontend expects the data to be in the following format:
 * {
 *   meta: {
 *     offset: number;
 *     limit: number;
 *     total: number;
 *   },
 *   data: [
 *     {
 *       logo: string; // URL of the organization's logo
 *       name: string; // Name of the organization
 *       contributions: number; // Total number of contributions
 *       contributionValue: number; // Value of the contribution
 *       website: string; // Website of the organization
 *     }
 *   ]
 * }
 */
/**
 * Query params:
 * - metric: 'all' | 'commits' | 'issues' (this needs to be defined)
 * - project OR collectionSlug: string (exactly one required)
 * - repository: string
 * - time-period: string
 * - offset: number
 * - limit: number
 */
export default defineEventHandler(async (event) => {
  const query = getQuery(event);

  const scope = getWidgetScope(query);
  const activityPlatform = query.platform as ActivityPlatforms;
  const activityType = query.activityType as ActivityTypes;
  const includeCodeContributions = getBooleanQueryParam(query, 'includeCodeContributions', true);
  const includeCollaborations = getBooleanQueryParam(query, 'includeCollaborations', false);
  const { limit, offset } = parseLimitOffsetQuery(query, { defaultLimit: 10, maxLimit: 100 });

  const repos = Array.isArray(query.repos) ? query.repos : query.repos ? [query.repos] : undefined;

  const filter: OrganizationsLeaderboardFilter = {
    ...scope,
    platform: activityPlatform !== ActivityPlatforms.ALL ? activityPlatform : undefined,
    activity_type: activityType !== ActivityTypes.ALL ? activityType : undefined,
    includeCodeContributions,
    includeCollaborations,
    repos,
    startDate: query.startDate ? DateTime.fromISO(query.startDate as string) : undefined,
    endDate: query.endDate ? DateTime.fromISO(query.endDate as string) : undefined,
    limit,
    offset,
  };

  const dataSource = createDataSource();
  const result = await dataSource.fetchOrganizationsLeaderboard(filter);

  return {
    meta: result.meta,
    data: result.data,
  };
});
