// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import redisDriver from 'unstorage/drivers/redis';

const cacheMountTtl = 60 * 60 * 24 * 3;

// Mounted at runtime so the Redis URL and its password never get compiled into the server bundle.
export default defineNitroPlugin(() => {
  const { redisUrl } = useRuntimeConfig();
  if (!redisUrl) {
    return;
  }

  const storage = useStorage();
  // Nitro sets no expiry on swr route-cache writes; writers with their own ttl keep it.
  storage.mount('redis', redisDriver({ url: redisUrl, ttl: cacheMountTtl }));
  // Nitro's default cache base (`/cache/**`) would otherwise fall back to an in-memory driver
  // that nuxt-og-image fills with rendered images and never evicts.
  storage.mount('cache', redisDriver({ url: redisUrl, base: 'nitro-cache', ttl: cacheMountTtl }));
});
