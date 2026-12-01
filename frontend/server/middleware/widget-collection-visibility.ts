// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { assertCollectionVisible } from '~~/server/utils/collection-visibility';

// Runs before the widget handlers and their route cache, so a hidden collection never reaches Tinybird.
export default defineEventHandler(async (event) => {
  if (!event.path.startsWith('/api/widget/')) {
    return;
  }

  const { collectionSlug } = getQuery(event);
  if (typeof collectionSlug === 'string' && collectionSlug.trim()) {
    await assertCollectionVisible(event, collectionSlug.trim());
  }
});
