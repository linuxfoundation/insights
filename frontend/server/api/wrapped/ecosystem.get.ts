// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchEcosystemWrapped } from '~~/server/data/tinybird/wrapped/ecosystem-wrapped';
import { isClientError } from '~~/server/utils/common';
import type { EcosystemWrapped } from '~~/types/wrapped/wrapped.types';

export default defineEventHandler(async (): Promise<EcosystemWrapped> => {
  try {
    const wrapped = await fetchEcosystemWrapped();
    if (!wrapped) {
      throw createError({ statusCode: 404, statusMessage: 'No Wrapped data yet' });
    }
    return wrapped;
  } catch (error: unknown) {
    if (isClientError(error)) {
      throw error;
    }
    console.error('Failed to fetch ecosystem Wrapped:', error);
    throw createError({ statusCode: 500, statusMessage: 'Failed to fetch Wrapped data' });
  }
});
