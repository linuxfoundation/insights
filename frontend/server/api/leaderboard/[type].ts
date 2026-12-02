// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { LEADERBOARD_KEYS } from '~~/config/leaderboard-slugs';
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { assertCollectionVisible } from '~~/server/utils/collection-visibility';
import {
  paginationTotal,
  paginationHasMore,
  parsePaginationQuery,
} from '~~/server/utils/pagination';
import { Leaderboard, LeaderboardTinybird } from '~~/types/leaderboard/leaderboard';
import { Pagination } from '~~/types/shared/pagination';

export default defineEventHandler(async (event): Promise<Pagination<Leaderboard>> => {
  const { type } = event.context.params as Record<string, string>;
  const query = getQuery(event);

  const { page, pageSize } = parsePaginationQuery(query, { defaultPageSize: 20, maxPageSize: 100 });
  const search: string | undefined = (query.search as string) || undefined;
  const collectionSlug: string | undefined = (query.collectionSlug as string) || undefined;

  if (!type) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Leaderboard key is required',
    });
  }

  // An unknown type 404s, so made-up paths never get a cache entry of their own.
  if (!LEADERBOARD_KEYS.includes(type)) {
    throw createError({ statusCode: 404, statusMessage: 'Leaderboard not found' });
  }

  if (collectionSlug) {
    await assertCollectionVisible(event, collectionSlug);
  }

  try {
    const response = await fetchFromTinybird<LeaderboardTinybird[]>('/v0/pipes/leaderboards.json', {
      leaderboardType: type,
      page,
      pageSize,
      search,
      collectionSlug,
    });

    return {
      data: response.data.map(({ collectionsSlugs: _collectionsSlugs, ...l }) => ({
        ...l,
        isLF: !!l.isLF,
      })),
      page: page,
      pageSize: pageSize,
      total: paginationTotal(response, page, pageSize),
      hasMore: paginationHasMore(response, page, pageSize),
    };
  } catch (error) {
    console.error('Error fetching leaderboard:', error);
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch leaderboard',
    });
  }
});
