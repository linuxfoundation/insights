// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it, vi } from 'vitest';

const load = async (env: Record<string, string>) => {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.resetModules();
  return import('./auth-cookies');
};

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('auth cookie options', () => {
  it.each(['production', 'staging', '', 'stagin'])(
    'marks cookies Secure for a built server with NUXT_APP_ENV=%j',
    async (appEnv) => {
      const { flowCookieOptions, sessionCookieOptions } = await load({
        NODE_ENV: 'production',
        NUXT_APP_ENV: appEnv,
      });

      expect(flowCookieOptions.secure).toBe(true);
      expect(sessionCookieOptions().secure).toBe(true);
    },
  );

  it('drops Secure only under the nuxt dev server', async () => {
    const { flowCookieOptions, sessionCookieOptions } = await load({
      NODE_ENV: 'development',
      NUXT_APP_ENV: 'production',
    });

    expect(flowCookieOptions.secure).toBe(false);
    expect(sessionCookieOptions().secure).toBe(false);
  });

  it('pins the session cookie domain only in production', async () => {
    const prod = await load({ NUXT_APP_ENV: 'production' });
    expect(prod.sessionCookieOptions()).toHaveProperty('domain');

    const staging = await load({ NUXT_APP_ENV: 'staging' });
    expect(staging.sessionCookieOptions()).not.toHaveProperty('domain');
  });
});
