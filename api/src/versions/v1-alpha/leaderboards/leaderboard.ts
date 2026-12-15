// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { FastifyPluginAsyncTypebox } from '@fastify/type-provider-typebox';
import { Type } from '@sinclair/typebox';

import { fetchPipe } from '../../../clients/tinybird.js';
import { collectionExists } from '../../../lib/collections-db.js';
import { NotFoundError } from '../../../lib/errors.js';
import {
  escapeLike,
  isBotContributor,
  isEntryRow,
  LeaderboardEntry,
  LeaderboardType,
  leaderboardTypes,
  LeaderboardTypeInfo,
  toEntry,
  type LeaderboardRow,
} from '../../../lib/leaderboards.js';
import { cursorForOffset, pipeWindow, requestedPage, toPage } from '../../../lib/pagination.js';
import { paginated, PaginationQuery } from '../../../schemas/common.js';

const pipePath = '/v0/pipes/leaderboards.json';
const pipeScanSize = 100;

const Params = Type.Object({ type: LeaderboardType });

const Query = Type.Object({
  search: Type.Optional(
    Type.String({
      description:
        'Keeps entries whose `name` contains this text, ignoring case. Ranks stay those of the whole leaderboard.',
    }),
  ),
  collectionSlug: Type.Optional(
    Type.String({
      description:
        'Keeps entries that belong to the collection with this slug. Ranks stay those of the whole leaderboard. ' +
        'An unknown or private collection returns 404.',
    }),
  ),
  ...PaginationQuery.properties,
});

const Leaderboard = Type.Object(
  {
    ...LeaderboardTypeInfo.properties,
    ...paginated(LeaderboardEntry, {
      data: 'Up to `pageSize` entries, by rank. Empty when no entry matches the filters.',
    }).properties,
  },
  { title: 'Leaderboard' },
);

const leaderboardRoutes: FastifyPluginAsyncTypebox = async (scope) => {
  scope.get(
    '/leaderboards/:type',
    {
      schema: {
        tags: ['Leaderboards'],
        summary: 'List the entries of one leaderboard',
        description:
          'Returns one leaderboard with its description, metric and unit, and its entries by rank, one page at a time. ' +
          '`search` matches part of the entry name, ignoring case, and `collectionSlug` keeps the entries of one collection. ' +
          'Both filters keep the global ranks, so a filtered page can start at any rank, and `totalCount` stays the size of the whole leaderboard. ' +
          'The contributors leaderboard excludes bot and automation accounts, so its ranks count human contributors only. ' +
          'Pages follow position, as the Pagination guide describes, and a cursor keeps its position when `pageSize` changes.',
        params: Params,
        querystring: Query,
        response: { 200: Leaderboard },
      },
      // Runs ahead of the response cache read, so a private slug never reaches a cached filter.
      preHandler: async (request) => {
        const { collectionSlug } = request.query;
        if (collectionSlug && !(await collectionExists(request, collectionSlug))) {
          throw new NotFoundError('Collection not found');
        }
      },
    },
    async (request) => {
      const { type } = request.params;
      const { search, collectionSlug } = request.query;
      const page = requestedPage(request.query);
      const info = leaderboardTypes.find((entry) => entry.type === type)!;

      if (type === 'contributors') {
        // The pipe ranks members before paginating, so one page of humans can span
        // several pipe windows when bots sit inside it. Scan from the start of the
        // pipe rows until this page is full, then rank the survivors among themselves.
        const needed = page.offset + page.pageSize;
        const humans: LeaderboardRow[] = [];
        let exhausted = false;
        let scanned = 0;
        while (!exhausted && humans.length < needed) {
          const rows = await fetchPipe<LeaderboardRow>(
            request,
            pipePath,
            {
              leaderboardType: type,
              search: search ? escapeLike(search) : undefined,
              collectionSlug: collectionSlug || undefined,
              limit: pipeScanSize,
              offset: scanned,
            },
            isEntryRow,
          );
          humans.push(...rows.filter((row) => !isBotContributor(row)));
          exhausted = rows.length < pipeScanSize;
          scanned += rows.length;
        }

        const data = humans
          .slice(page.offset, needed)
          .map((row, index) => toEntry({ ...row, rank: page.offset + index + 1 }));
        const hasMore = humans.length > needed || !exhausted;
        return {
          ...info,
          data,
          pageSize: page.pageSize,
          nextCursor: hasMore ? cursorForOffset(needed) : null,
        };
      }

      const rows = await fetchPipe<LeaderboardRow>(
        request,
        pipePath,
        {
          leaderboardType: type,
          search: search ? escapeLike(search) : undefined,
          collectionSlug: collectionSlug || undefined,
          ...pipeWindow(page),
        },
        isEntryRow,
      );

      // The pipe applies LIMIT and OFFSET after its only ORDER BY, so rows arrive in the order
      // toPage needs.
      return { ...info, ...toPage(rows.map(toEntry), page) };
    },
  );
};

export default leaderboardRoutes;
