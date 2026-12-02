// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';

const BADGE_CACHE_SECONDS = 3600;
const MAX_BADGE_REPOS = 20;
const MAX_REPO_LENGTH = 300;

const badRepos = () => createError({ statusCode: 400, statusMessage: 'Invalid repos' });

// Sorted and deduplicated so the same repository set always maps to one cache entry.
export function parseBadgeRepos(value: unknown): string[] | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw badRepos();
  const repos = [...new Set(value.split(',').map((repo) => repo.trim()))].filter(Boolean).sort();
  if (repos.length > MAX_BADGE_REPOS || repos.some((repo) => repo.length > MAX_REPO_LENGTH)) {
    throw badRepos();
  }
  return repos.length > 0 ? repos : undefined;
}

export const badgeCacheKey = (project: string, repos?: string[]) =>
  createHash('sha256')
    .update(JSON.stringify([project, repos ?? []]))
    .digest('hex');

// Caches by validated input only, "not found" (null) included, so junk params never reach Tinybird.
export function cachedBadgeLookup<T>(
  name: string,
  lookup: (project: string, repos?: string[]) => Promise<T | null>,
): (project: string, repos?: string[]) => Promise<T | null> {
  if (process.env.NUXT_APP_ENV !== 'production') return lookup;
  return defineCachedFunction(lookup, {
    name: `badge-${name}`,
    maxAge: BADGE_CACHE_SECONDS,
    base: 'redis',
    swr: false,
    getKey: badgeCacheKey,
  });
}
