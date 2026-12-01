// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import {
  paginationTotal,
  paginationHasMore,
  parsePaginationQuery,
} from '~~/server/utils/pagination';
import { CommunityMentions } from '~~/types/community/community';
import { Pagination } from '~~/types/shared/pagination';

export default defineEventHandler(async (event): Promise<Pagination<CommunityMentions>> => {
  const query = getQuery(event);
  const projectSlug = query.projectSlug as string;

  if (!projectSlug) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Project slug is required',
    });
  }

  const { page, pageSize } = parsePaginationQuery(query, { defaultPageSize: 20, maxPageSize: 100 });
  const platforms = Array.isArray(query.platforms)
    ? query.platforms
    : query.platforms
      ? [query.platforms]
      : undefined;
  const keywords = Array.isArray(query.keywords)
    ? query.keywords
    : query.keywords
      ? [query.keywords]
      : undefined;
  const sentiments = Array.isArray(query.sentiments)
    ? query.sentiments
    : query.sentiments
      ? [query.sentiments]
      : undefined;
  const languages = Array.isArray(query.languages)
    ? query.languages
    : query.languages
      ? [query.languages]
      : undefined;

  try {
    const response = await fetchFromTinybird<CommunityMentions[]>('/v0/pipes/mentions_list.json', {
      page,
      pageSize,
      platforms,
      keywords,
      sentiments,
      languages,
      projectSlug,
    });

    return {
      data: response.data,
      page: page,
      pageSize: pageSize,
      total: paginationTotal(response, page, pageSize),
      hasMore: paginationHasMore(response, page, pageSize),
    };
  } catch (error) {
    console.error('Error fetching mentions list:', error);
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch mentions list',
    });
  }
});
