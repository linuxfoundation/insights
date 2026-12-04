// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { FEATURED_WRAPPED_FOUNDATIONS } from '~~/config/wrapped-foundations';
import type { WrappedFoundation } from '~~/types/wrapped/wrapped.types';

import { fetchFromTinybird } from '../tinybird';

// The numbers for the featured foundation cards, in card order: one single-row lookup per
// foundation. A foundation without a story is left out; a failed lookup fails the whole list, so
// a partial answer is never cached.
export async function fetchWrappedFoundations(): Promise<WrappedFoundation[]> {
  const rows = await Promise.all(
    FEATURED_WRAPPED_FOUNDATIONS.map(async ({ slug }) => {
      const response = await fetchFromTinybird<WrappedFoundation[]>(
        '/v0/pipes/wrapped_collection.json',
        { collectionSlug: slug },
      );
      return response.data?.[0];
    }),
  );
  return rows
    .filter((row) => row !== undefined)
    .map((row) => ({
      name: row.name,
      slug: row.slug,
      logoUrl: row.logoUrl || '',
      activityCount: Number(row.activityCount),
      contributorCount: Number(row.contributorCount),
      activeProjectCount: Number(row.activeProjectCount),
    }));
}
