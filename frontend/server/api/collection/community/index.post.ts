// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { Pool } from 'pg';

import {
  CommunityCollectionRepository,
  type CommunityCollection,
  type CreateCommunityCollectionInput,
} from '~~/server/repo/communityCollection.repo';
import { InsightsSsoUserRepository } from '~~/server/repo/insightsSsoUser.repo';
import { COLLECTION_WRITE_LIMIT, enforceChatQuota } from '~~/server/utils/chat-quota';
import {
  assertCollectionFieldTypes,
  assertCollectionTextLengths,
} from '~~/server/utils/collection-input';
import { getAuthUsername } from '~~/server/utils/common';
import { checkGuardrails } from '~~/server/utils/guardrail';
import type { DecodedOidcToken } from '~~/types/auth/auth-jwt.types';

/**
 * API Endpoint: POST /api/collection/community
 * Description: Creates a new community collection for the authenticated user.
 *
 * Request Body:
 * - name (string, required): Collection name
 * - description (string, optional): Collection description
 * - isPrivate (boolean, optional): Whether the collection is private (default: false)
 * - projects (string[], optional): List of project IDs
 * - repositoryUrls (string[], optional): List of repository URLs
 *
 * Response:
 * - 201: Created collection
 * - 400: Validation error
 * - 401: Unauthorized
 * - 429: Too many collection changes
 * - 500: Internal Server Error
 */
export default defineEventHandler(async (event): Promise<CommunityCollection | Error> => {
  const user = event.context.user as DecodedOidcToken | undefined;

  if (!user?.sub) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }

  const body = await readBody<Partial<CreateCommunityCollectionInput>>(event);

  if (!body || typeof body !== 'object') {
    throw createError({ statusCode: 400, statusMessage: 'Request body is required' });
  }

  assertCollectionFieldTypes(body);

  if (!body.name?.trim()) {
    throw createError({ statusCode: 400, statusMessage: 'Name is required' });
  }

  assertCollectionTextLengths(body);

  if (body.projects !== undefined) {
    if (!Array.isArray(body.projects) || body.projects.some((p) => typeof p !== 'string' || !p)) {
      throw createError({
        statusCode: 400,
        statusMessage: 'projects must be an array of non-empty strings',
      });
    }

    if (body.projects.length > 1000) {
      throw createError({ statusCode: 400, statusMessage: 'projects cannot exceed 1000 items' });
    }
  }

  if (body.repositoryUrls !== undefined) {
    if (!Array.isArray(body.repositoryUrls)) {
      throw createError({
        statusCode: 400,
        statusMessage: 'repositoryUrls must be an array of non-empty strings',
      });
    }

    body.repositoryUrls = body.repositoryUrls.map((u) => (typeof u === 'string' ? u.trim() : u));

    if (body.repositoryUrls.some((u) => typeof u !== 'string' || !u)) {
      throw createError({
        statusCode: 400,
        statusMessage: 'repositoryUrls must be an array of non-empty strings',
      });
    }

    if (body.repositoryUrls.length > 1000) {
      throw createError({
        statusCode: 400,
        statusMessage: 'repositoryUrls cannot exceed 1000 items',
      });
    }
  }

  const cmDbPool = event.context.cmDbPool as Pool | undefined;

  if (!cmDbPool) {
    throw createError({ statusCode: 503, statusMessage: 'Database not available' });
  }

  await enforceChatQuota(event, 'collectionWrite', { limitMessage: COLLECTION_WRITE_LIMIT });

  try {
    // Run guardrail checks on name and description if collection is public
    if (!body.isPrivate) {
      const guardrailResult = await checkGuardrails(event, [
        { field: 'name', value: body.name.trim() },
        { field: 'description', value: body.description?.trim() || '' },
      ]);

      if (guardrailResult.blocked) {
        throw createError({
          statusCode: 422,
          statusMessage: guardrailResult.message,
          data: { field: guardrailResult.field },
        });
      }
    }

    // Derive username from Auth0 sub (e.g. "auth0|abc123" -> "abc123")
    const username = getAuthUsername(user.sub);

    // Upsert SSO user
    const ssoUserRepo = new InsightsSsoUserRepository(cmDbPool);
    const ssoUser = await ssoUserRepo.upsert({
      id: user.sub,
      displayName: user.name,
      avatarUrl: user.picture,
      email: user.email,
      username,
    });

    const repo = new CommunityCollectionRepository(cmDbPool);
    const collection = await repo.create({
      name: body.name.trim(),
      description: body.description?.trim(),
      isPrivate: body.isPrivate,
      ssoUserId: ssoUser.id,
      projects: body.projects,
      repositoryUrls: body.repositoryUrls,
    });

    setResponseStatus(event, 201);
    return collection;
  } catch (error: unknown) {
    if (error && typeof error === 'object' && 'statusCode' in error) {
      throw error;
    }
    console.error('Error creating community collection:', error);
    throw createError({ statusCode: 500, statusMessage: 'Internal Server Error' });
  }
});
