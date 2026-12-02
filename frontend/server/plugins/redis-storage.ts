// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import redisDriver from 'unstorage/drivers/redis';

import { DEFAULT_REDIS_CACHE_MAX_BYTES, withCacheBudget } from '~~/server/utils/redis-cache-budget';

const cacheMountTtl = 60 * 60 * 24 * 3;

// Mounted at runtime so the Redis URL and its password never get compiled into the server bundle.
export default defineNitroPlugin(() => {
  const { redisUrl, redisCacheMaxBytes } = useRuntimeConfig();
  if (!redisUrl) {
    return;
  }

  const storage = useStorage();
  const maxUsedBytes = Number(redisCacheMaxBytes) || DEFAULT_REDIS_CACHE_MAX_BYTES;
  // Nitro sets no expiry on swr route-cache writes; writers with their own ttl keep it.
  storage.mount(
    'redis',
    withCacheBudget(redisDriver({ url: redisUrl, ttl: cacheMountTtl }), {
      maxUsedBytes,
      isCacheKey: (key) => key.startsWith('nitro:'),
    }),
  );
  // Keeps og-image renders off the heap; dev already mounts `cache` on disk.
  if (!import.meta.dev) {
    storage.mount(
      'cache',
      withCacheBudget(redisDriver({ url: redisUrl, base: 'nitro-cache', ttl: cacheMountTtl }), {
        maxUsedBytes,
        isCacheKey: () => true,
      }),
    );
  }
});
