// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { assertCollectionVisible } from '~~/server/utils/collection-visibility';
import { paginationTotal, paginationHasMore } from '~~/server/utils/pagination';
import { Leaderboard, LeaderboardTinybird } from '~~/types/leaderboard/leaderboard';
import { Pagination } from '~~/types/shared/pagination';

export default defineEventHandler(async (event): Promise<Pagination<Leaderboard>> => {
  const { type } = event.context.params as Record<string, string>;
  const query = getQuery(event);

  const page: number = (query.page as number) || 0;
  const pageSize: number = (query.pageSize as number) || 20;
  const search: string | undefined = (query.search as string) || undefined;
  const collectionSlug: string | undefined = (query.collectionSlug as string) || undefined;

  if (!type) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Leaderboard key is required',
    });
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
