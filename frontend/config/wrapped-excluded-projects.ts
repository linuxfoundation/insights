// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// Projects that get no Wrapped story. Their /wrapped/<slug> URL redirects to the Wrapped
// discovery page, and the project page and the Wrapped search stop linking to it.
// /api/wrapped/excluded-projects adds the foundation-named projects, and the project page and redirect use that list.
export const WRAPPED_EXCLUDED_PROJECT_SLUGS = ['overture'];

export const isWrappedExcludedProject = (slug: string): boolean =>
  WRAPPED_EXCLUDED_PROJECT_SLUGS.includes(slug.toLowerCase());
