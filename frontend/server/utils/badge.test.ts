// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it, vi } from 'vitest';

import { badgeCacheKey, cachedBadgeLookup, parseBadgeRepos } from './badge';

global.createError = vi.fn((input) => input) as never;

describe('parseBadgeRepos', () => {
  it('sorts, trims and dedupes so one repository set has one cache key', () => {
    expect(parseBadgeRepos(' b ,a,b,, ')).toEqual(['a', 'b']);
    expect(badgeCacheKey('k8s', parseBadgeRepos('b,a'))).toBe(
      badgeCacheKey('k8s', parseBadgeRepos('a,b,a')),
    );
  });

  it.each([undefined, '', ' , '])('treats %j as no repository filter', (value) => {
    expect(parseBadgeRepos(value)).toBeUndefined();
  });

  it.each([
    ['more than 20 repositories', Array.from({ length: 21 }, (_, i) => `r${i}`).join(',')],
    ['an overlong repository', 'x'.repeat(301)],
    ['a repeated repos parameter', ['a', 'b']],
  ])('rejects %s with 400', (_label, value) => {
    expect(() => parseBadgeRepos(value)).toThrow(expect.objectContaining({ statusCode: 400 }));
  });
});

describe('cachedBadgeLookup', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('caches in Redis by project and repository set in production', () => {
    vi.stubEnv('NUXT_APP_ENV', 'production');
    const defineCachedFunction = vi.fn((fn) => fn);
    vi.stubGlobal('defineCachedFunction', defineCachedFunction);

    cachedBadgeLookup('health-score', async () => null);

    expect(defineCachedFunction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ base: 'redis', maxAge: 3600, getKey: badgeCacheKey }),
    );
  });

  it('keeps different repository sets apart', () => {
    expect(badgeCacheKey('k8s', ['a.b'])).not.toBe(badgeCacheKey('k8s', ['ab']));
    expect(badgeCacheKey('k8s')).not.toBe(badgeCacheKey('k8s', ['a']));
  });
});
