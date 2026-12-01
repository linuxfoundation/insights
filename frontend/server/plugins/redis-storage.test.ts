// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mount = vi.fn();
const config = vi.hoisted(() => ({ redisUrl: '' }));

vi.mock('unstorage/drivers/redis', () => ({ default: (options: object) => ({ options }) }));
vi.stubGlobal('defineNitroPlugin', (plugin: () => void) => plugin);
mockNuxtImport('useRuntimeConfig', (original) => () => ({ ...original(), ...config }));
vi.stubGlobal('useStorage', () => ({ mount }));

const mounted = () => Object.fromEntries(mount.mock.calls.map(([base, d]) => [base, d.options]));

describe('redis storage plugin', () => {
  beforeEach(() => {
    mount.mockClear();
  });

  it('mounts redis from the runtime url, with a default ttl so swr route-cache keys expire', async () => {
    config.redisUrl = 'redis://:pw@redis:6379';
    const { default: plugin } = await import('./redis-storage');

    plugin();

    expect(mounted().redis).toMatchObject({ url: 'redis://:pw@redis:6379' });
    expect(mounted().redis.ttl).toBeGreaterThan(0);
    expect(mounted().cache).toMatchObject({ url: 'redis://:pw@redis:6379', base: 'nitro-cache' });
  });

  it('mounts nothing without a url', async () => {
    config.redisUrl = '';
    const { default: plugin } = await import('./redis-storage');

    plugin();

    expect(mount).not.toHaveBeenCalled();
  });
});
