// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { assertCollectionVisible } from '~~/server/utils/collection-visibility';
import {
  paginationTotal,
  paginationHasMore,
  parseCappedInteger,
  parsePaginationQuery,
} from '~~/server/utils/pagination';
import { Leaderboard, LeaderboardTinybird } from '~~/types/leaderboard/leaderboard';
import { Pagination } from '~~/types/shared/pagination';

export default defineEventHandler(async (event): Promise<Pagination<Leaderboard>> => {
  const query = getQuery(event);

  const { page, pageSize } = parsePaginationQuery(query, { defaultPageSize: 20, maxPageSize: 100 });
  // leaderboards.pipe drops its LIMIT when maxRank is set, so the rank cap bounds the result.
  const maxRank = parseCappedInteger(query.maxRank, 10);
  const slug: string | undefined = (query.slug as string) || undefined;
  const search: string | undefined = (query.search as string) || undefined;
  const collectionSlug: string | undefined = (query.collectionSlug as string) || undefined;

  if (collectionSlug) {
    await assertCollectionVisible(event, collectionSlug);
  }

  try {
    const response = await fetchFromTinybird<LeaderboardTinybird[]>('/v0/pipes/leaderboards.json', {
      page,
      pageSize,
      search,
      maxRank,
      slug,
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
    console.error('Error fetching leaderboard list:', error);
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch leaderboard list',
    });
  }
});
