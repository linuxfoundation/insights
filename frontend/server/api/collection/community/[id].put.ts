// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { Pool } from 'pg';

import {
  type CommunityCollection,
  CommunityCollectionRepository,
  type LockedCollectionState,
  type UpdateCommunityCollectionInput,
} from '~~/server/repo/communityCollection.repo';
import { InsightsSsoUserRepository } from '~~/server/repo/insightsSsoUser.repo';
import { COLLECTION_WRITE_LIMIT, enforceChatQuota } from '~~/server/utils/chat-quota';
import {
  assertCollectionFieldTypes,
  assertCollectionTextLengths,
} from '~~/server/utils/collection-input';
import { invalidateCollectionFilteredCaches } from '~~/server/utils/collection-visibility';
import { getAuthUsername } from '~~/server/utils/common';
import { checkGuardrails } from '~~/server/utils/guardrail';
import type { DecodedOidcToken } from '~~/types/auth/auth-jwt.types';

/**
 * API Endpoint: PUT /api/collection/community/:id
 * Description: Updates a community collection owned by the authenticated user.
 *
 * URL Parameters:
 * - id (string, required): Collection ID
 *
 * Request Body:
 * - name (string, optional): Collection name
 * - description (string, optional): Collection description
 * - isPrivate (boolean, optional): Whether the collection is private
 * - projects (string[], optional): List of project IDs
 * - repositoryUrls (string[], optional): List of repository URLs
 *
 * Response:
 * - 200: Updated collection
 * - 401: Unauthorized
 * - 403: Forbidden (not the owner)
 * - 404: Collection not found
 * - 409: Collection changed during moderation, retry
 * - 429: Too many collection changes or moderated updates
 * - 500: Internal Server Error
 */
export default defineEventHandler(async (event): Promise<CommunityCollection | Error> => {
  const user = event.context.user as DecodedOidcToken | undefined;

  if (!user?.sub) {
    throw createError({ statusCode: 401, statusMessage: 'Unauthorized' });
  }

  const { id } = event.context.params as Record<string, string>;

  if (!id) {
    throw createError({ statusCode: 400, statusMessage: 'Collection ID is required' });
  }

  const body = await readBody<Partial<UpdateCommunityCollectionInput>>(event);

  if (!body || typeof body !== 'object') {
    throw createError({ statusCode: 400, statusMessage: 'Request body is required' });
  }

  assertCollectionFieldTypes(body);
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
    const repo = new CommunityCollectionRepository(cmDbPool);
    const username = getAuthUsername(user.sub);

    const ssoUserRepo = new InsightsSsoUserRepository(cmDbPool);
    const ssoUser = await ssoUserRepo.upsert({
      id: user.sub,
      displayName: user.name,
      avatarUrl: user.picture,
      email: user.email,
      username,
    });

    // The text and visibility this request leaves on a row in the given state.
    const planFor = (row: LockedCollectionState) => ({
      isPrivate: body.isPrivate ?? row.isPrivate,
      name: (body.name ?? row.name).trim(),
      description: (body.description ?? row.description ?? '').trim(),
    });
    const keepsPublicText = (row: LockedCollectionState, plan: ReturnType<typeof planFor>) =>
      !row.isPrivate &&
      plan.name === row.name.trim() &&
      plan.description === (row.description ?? '').trim();

    // Moderate before update() takes the row lock and a pooled connection.
    const snapshot = await repo.findOwnedState(id, ssoUser.id);
    const planned = planFor(snapshot);
    let moderated: ReturnType<typeof planFor> | null = null;

    if (!planned.isPrivate && !keepsPublicText(snapshot, planned)) {
      const guardrailResult = await checkGuardrails(event, [
        { field: 'name', value: planned.name },
        { field: 'description', value: planned.description },
      ]);

      if (guardrailResult.blocked) {
        throw createError({
          statusCode: 422,
          statusMessage: guardrailResult.message,
          data: { field: guardrailResult.field },
        });
      }
      moderated = planned;
    }

    let wasPublic = false;
    const updated = await repo.update(
      id,
      ssoUser.id,
      {
        name: body.name?.trim(),
        description: body.description?.trim(),
        isPrivate: body.isPrivate,
        projects: body.projects,
        repositoryUrls: body.repositoryUrls,
      },
      // On the locked row: only already-public or just-moderated text may end up public.
      (current) => {
        wasPublic = !current.isPrivate;
        const final = planFor(current);
        if (final.isPrivate || keepsPublicText(current, final)) return;
        if (moderated?.name === final.name && moderated.description === final.description) return;

        throw createError({
          statusCode: 409,
          statusMessage: 'The collection changed during this update. Please try again.',
        });
      },
    );

    if (body.isPrivate === true && wasPublic) {
      await invalidateCollectionFilteredCaches();
    }

    return updated;
  } catch (error: unknown) {
    if (error && typeof error === 'object' && 'statusCode' in error) {
      throw error;
    }
    console.error('Error updating community collection:', error);
    throw createError({ statusCode: 500, statusMessage: 'Internal Server Error' });
  }
});
