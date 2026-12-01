// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { parsePaginationQuery } from '~~/server/utils/pagination';
import { OrgDashContributors } from '~~/types/organization-dashboard';

export default defineEventHandler(async (event): Promise<OrgDashContributors[]> => {
  const query = getQuery(event);
  const slugs = Array.isArray(query.slugs) ? query.slugs : query.slugs ? [query.slugs] : undefined;
  const organizationIds = Array.isArray(query.organizationIds)
    ? query.organizationIds
    : query.organizationIds
      ? [query.organizationIds]
      : undefined;
  const { page, pageSize } = parsePaginationQuery(query, { defaultPageSize: 20, maxPageSize: 100 });

  try {
    const res = await fetchFromTinybird<OrgDashContributors[]>('/v0/pipes/org_dash_metrics.json', {
      organizationIds,
      slugs,
      page,
      pageSize,
    });

    return res.data;
  } catch (error) {
    console.error('Error fetching organization dashboard metrics from TinyBird:', error);
    throw createError({ statusCode: 500, statusMessage: 'Internal Server Error' });
  }
});
