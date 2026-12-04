// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { WrappedFoundation } from '~~/types/wrapped/wrapped.types';

import { fetchFromTinybird } from '../tinybird';

// Every foundation collection with a Wrapped story, busiest first.
export async function fetchWrappedFoundations(): Promise<WrappedFoundation[]> {
  const response = await fetchFromTinybird<WrappedFoundation[]>(
    '/v0/pipes/wrapped_collections.json',
    {},
  );
  return (response.data || []).map((row) => ({
    name: row.name,
    slug: row.slug,
    logoUrl: row.logoUrl || '',
    activityCount: Number(row.activityCount),
    contributorCount: Number(row.contributorCount),
    activeProjectCount: Number(row.activeProjectCount),
  }));
}
