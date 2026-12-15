// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { LEADERBOARD_KEYS } from '~~/config/leaderboard-slugs';
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { isBotContributor } from '~~/server/utils/bot-contributor';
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

  const toRow = ({ collectionsSlugs: _collectionsSlugs, ...l }: LeaderboardTinybird) => ({
    ...l,
    isLF: !!l.isLF,
  });

  try {
    if (type !== 'contributors') {
      const response = await fetchFromTinybird<LeaderboardTinybird[]>(
        '/v0/pipes/leaderboards.json',
        {
          leaderboardType: type,
          page,
          pageSize,
          search,
          collectionSlug,
        },
      );

      return {
        data: response.data.map(toRow),
        page: page,
        pageSize: pageSize,
        total: paginationTotal(response, page, pageSize),
        hasMore: paginationHasMore(response, page, pageSize),
      };
    }

    // The pipe ranks members before paginating, so one page of humans can span several
    // pipe pages when bots sit inside it. Scan from the first pipe page until this page
    // is full or the rows run out, then rank the survivors among themselves.
    const wanted = (page + 1) * pageSize;
    const pipePageSize = 100;
    const humans: LeaderboardTinybird[] = [];
    let exhausted = false;
    let lastPipePage = 0;
    let response: Awaited<ReturnType<typeof fetchFromTinybird<LeaderboardTinybird[]>>> | undefined;
    for (let pipePage = 0; !exhausted && humans.length < wanted; pipePage++) {
      lastPipePage = pipePage;
      response = await fetchFromTinybird<LeaderboardTinybird[]>('/v0/pipes/leaderboards.json', {
        leaderboardType: type,
        page: pipePage,
        pageSize: pipePageSize,
        search,
        collectionSlug,
      });
      humans.push(...response.data.filter((row) => !isBotContributor(row)));
      exhausted = response.data.length < pipePageSize;
    }

    const data = humans
      .slice(page * pageSize, wanted)
      .map((row, index) => ({ ...toRow(row), rank: page * pageSize + index + 1 }));

    return {
      data,
      page: page,
      pageSize: pageSize,
      total: exhausted ? humans.length : paginationTotal(response!, lastPipePage, pipePageSize),
      hasMore: humans.length > wanted || !exhausted,
    };
  } catch (error) {
    console.error('Error fetching leaderboard:', error);
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to fetch leaderboard',
    });
  }
});
