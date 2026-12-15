// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { isBotContributor } from '~~/server/utils/bot-contributor';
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

    const toRow = ({ collectionsSlugs: _collectionsSlugs, ...l }: LeaderboardTinybird) => ({
      ...l,
      isLF: !!l.isLF,
    });
    const isBotRow = (row: LeaderboardTinybird) =>
      row.leaderboardType === 'contributors' && isBotContributor(row);

    let rows = response.data.filter((row) => !isBotRow(row));

    // A rank cap can spend contributor slots on bots, so top the preview up from a
    // contributors-only fetch and rank the survivors among themselves.
    if (!slug && maxRank !== undefined) {
      let contributors = rows.filter((row) => row.leaderboardType === 'contributors');
      if (contributors.length < maxRank) {
        const extra = await fetchFromTinybird<LeaderboardTinybird[]>(
          '/v0/pipes/leaderboards.json',
          {
            leaderboardType: 'contributors',
            page: 0,
            pageSize: 100,
            search,
            collectionSlug,
          },
        );
        contributors = extra.data.filter((row) => !isBotContributor(row));
      }
      const ranked = contributors
        .slice(0, maxRank)
        .map((row, index) => ({ ...row, rank: index + 1 }));
      rows = [...rows.filter((row) => row.leaderboardType !== 'contributors'), ...ranked];
    }

    return {
      data: rows.map(toRow),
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
