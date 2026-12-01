// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { Pool } from 'pg';

import {
  CommunityCollectionRepository,
  type CommunityCollection,
} from '~~/server/repo/communityCollection.repo';
import { InsightsSsoUserRepository } from '~~/server/repo/insightsSsoUser.repo';
import { getAuthUsername } from '~~/server/utils/common';
import { parsePaginationQuery } from '~~/server/utils/pagination';
import type { DecodedOidcToken } from '~~/types/auth/auth-jwt.types';
import type { Pagination } from '~~/types/shared/pagination';

/**
 * API Endpoint: GET /api/collection/community/my
 * Description: Returns a paginated list of community collections owned by the authenticated user.
 *
 * Query Parameters:
 * - page (number, optional): The page number to fetch (default is 0).
 * - pageSize (number, optional): The number of items per page (default is 10).
 *
 * Response:
 * - 200: Paginated list of collections
 * - 401: Unauthorized
 * - 500: Internal Server Error
 */
export default defineEventHandler(
  async (event): Promise<Pagination<CommunityCollection> | Error> => {
    const user = event.context.user as DecodedOidcToken | undefined;

    if (!user?.sub) {
      throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
    }

    const cmDbPool = event.context.cmDbPool as Pool | undefined;

    if (!cmDbPool) {
      throw createError({ statusCode: 503, statusMessage: 'Database not available' });
    }

    const query = getQuery(event);
    const { page, pageSize } = parsePaginationQuery(query, {
      defaultPageSize: 10,
      maxPageSize: 100,
    });

    try {
      const username = getAuthUsername(user.sub);

      const ssoUserRepo = new InsightsSsoUserRepository(cmDbPool);
      const ssoUser = await ssoUserRepo.findByUsername(username);

      if (!ssoUser) {
        return {
          page,
          pageSize,
          total: 0,
          data: [],
        };
      }

      const repo = new CommunityCollectionRepository(cmDbPool);
      const result = await repo.findBySsoUserId(ssoUser.id, { page, pageSize });

      const owner = {
        name: ssoUser.displayName || '',
        logo: ssoUser.avatarUrl || '',
      };

      return {
        page,
        pageSize,
        total: result.total,
        data: result.data.map((c) => ({ ...c, owner })),
      };
    } catch (error) {
      console.error('Error fetching user collections:', error);
      throw createError({ statusCode: 500, statusMessage: 'Internal Server Error' });
    }
  },
);
