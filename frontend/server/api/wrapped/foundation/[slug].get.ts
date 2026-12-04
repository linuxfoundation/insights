// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchEcosystemWrapped } from '~~/server/data/tinybird/wrapped/ecosystem-wrapped';
import { isClientError } from '~~/server/utils/common';
import type { EcosystemWrapped } from '~~/types/wrapped/wrapped.types';

export default defineEventHandler(async (event): Promise<EcosystemWrapped> => {
  const slug = getRouterParam(event, 'slug', { decode: true });
  if (!slug) {
    throw createError({ statusCode: 400, statusMessage: 'Foundation slug is required' });
  }

  try {
    const wrapped = await fetchEcosystemWrapped(slug);
    if (!wrapped) {
      throw createError({ statusCode: 404, statusMessage: 'No Wrapped data for this foundation' });
    }
    return wrapped;
  } catch (error: unknown) {
    if (isClientError(error)) {
      throw error;
    }
    console.error('Failed to fetch foundation Wrapped:', error);
    throw createError({ statusCode: 500, statusMessage: 'Failed to fetch Wrapped data' });
  }
});
