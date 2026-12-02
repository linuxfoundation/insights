// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { isProjectSlug } from '~~/server/utils/project-slug';

const PROJECT_ROUTE_PREFIX = '/api/project/';

// An empty or malformed [slug] would otherwise reach Tinybird as an unscoped, all-project query.
export default defineEventHandler((event) => {
  const pathname = event.path.split('?')[0] ?? '';
  if (!pathname.startsWith(PROJECT_ROUTE_PREFIX)) {
    return;
  }

  const rest = pathname.slice(PROJECT_ROUTE_PREFIX.length);
  if (rest === '') {
    return;
  }

  let slug = rest.split('/')[0] ?? '';
  try {
    slug = decodeURIComponent(slug);
  } catch {
    slug = '';
  }
  if (!isProjectSlug(slug)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid project slug' });
  }
});
