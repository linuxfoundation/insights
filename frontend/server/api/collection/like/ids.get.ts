// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { Pool } from 'pg';

import { CollectionLikeRepository } from '~~/server/repo/collectionLike.repo';
import { InsightsSsoUserRepository } from '~~/server/repo/insightsSsoUser.repo';
import { getAuthUsername } from '~~/server/utils/common';
import type { DecodedOidcToken } from '~~/types/auth/auth-jwt.types';

/**
 * API Endpoint: GET /api/collection/like/ids
 * Description: Returns the ids of the collections liked by the authenticated user.
 *
 * Response:
 * - 200: { ids: string[] }
 * - 401: Unauthorized
 * - 500: Internal Server Error
 */
export default defineEventHandler(async (event): Promise<{ ids: string[] } | Error> => {
  const user = event.context.user as DecodedOidcToken | undefined;

  if (!user?.sub) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }

  const cmDbPool = event.context.cmDbPool as Pool | undefined;

  if (!cmDbPool) {
    throw createError({ statusCode: 503, statusMessage: 'Database not available' });
  }

  try {
    const ssoUser = await new InsightsSsoUserRepository(cmDbPool).findByUsername(
      getAuthUsername(user.sub),
    );

    if (!ssoUser) {
      return { ids: [] };
    }

    return { ids: await new CollectionLikeRepository(cmDbPool).findLikedIds(ssoUser.id) };
  } catch (error) {
    console.error('Error fetching liked collection ids:', error);
    throw createError({ statusCode: 500, statusMessage: 'Internal Server Error' });
  }
});
