// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { WRAPPED_EXCLUDED_PROJECT_SLUGS } from '~~/config/wrapped-excluded-projects';

import { fetchFromTinybird } from '../tinybird';

// The static exclusions plus the foundation-named projects, the same rule the Wrapped search uses.
export async function fetchWrappedExcludedProjectSlugs(): Promise<string[]> {
  const response = await fetchFromTinybird<{ slug: string }[]>(
    '/v0/pipes/foundation_named_projects_list.json',
    {},
  );
  const slugs = [
    ...WRAPPED_EXCLUDED_PROJECT_SLUGS,
    ...(response.data ?? []).map((row) => row.slug),
  ];
  // Slugs stay case-sensitive, as in the search pipe: `ACT` and `act` are different projects.
  return [...new Set(slugs)];
}
