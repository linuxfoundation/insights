// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

const SCAN_COUNT = 1000;

interface RedisScan {
  scan(cursor: string, ...args: (string | number)[]): Promise<[string, string[]]>;
  unlink(...keys: string[]): Promise<number>;
}

// Nitro stores cached handlers as `nitro:<group>:_:<escaped key>.json` on the `redis` mount.
export function routeCacheKeyPattern(keyPrefix: string): string {
  return `nitro:*:_:${keyPrefix.replace(/[*?[\]\\]/g, '\\$&')}*`;
}

/**
 * Removes Nitro route cache entries whose cache key starts with one of the given prefixes.
 * Redis matches the keys during SCAN, so only matching keys reach the app.
 */
export async function invalidateRouteCache(keyPrefixes: string[]) {
  try {
    // Without a Redis mount (local dev) there is no shared route cache to clear.
    const redis = useStorage().getMount('redis').driver.getInstance?.() as RedisScan | undefined;
    if (!redis?.scan) {
      if (useRuntimeConfig().redisUrl)
        console.warn('Route cache invalidation skipped: no Redis client');
      return;
    }

    for (const keyPrefix of keyPrefixes) {
      let cursor = '0';
      do {
        const [next, keys] = await redis.scan(
          cursor,
          'MATCH',
          routeCacheKeyPattern(keyPrefix),
          'COUNT',
          SCAN_COUNT,
        );
        cursor = next;
        if (keys.length > 0) await redis.unlink(...keys);
      } while (cursor !== '0');
    }
  } catch (error) {
    // Cache invalidation is best-effort — don't break the request if it fails
    console.warn('Failed to invalidate route cache:', error);
  }
}
