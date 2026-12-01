// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import type { DecodedOidcToken } from '~~/types/auth/auth-jwt.types';

const verifyOrRefreshOidcToken = vi.hoisted(() => vi.fn());

vi.mock('../utils/auth-refresh', () => ({ verifyOrRefreshOidcToken }));
vi.mock('../utils/common', () => ({ isLocal: false }));

// @ts-expect-error - stubbing Nitro auto-imports for unit tests
global.defineEventHandler = vi.fn((handler) => handler);
// @ts-expect-error - stubbing Nitro auto-imports for unit tests
global.getRouterParam = vi.fn(() => undefined);
// @ts-expect-error - stubbing Nitro auto-imports for unit tests
global.createError = vi.fn((error) => error);

mockNuxtImport('useRuntimeConfig', (original) => () => ({
  ...original(),
  lfxAuth0TokenClaimGroupName: 'lfx-insights',
}));

const { default: jwtAuth } = await import('./jwt-auth');

const run = (url: string) =>
  (jwtAuth as unknown as (event: H3Event) => Promise<void>)({
    node: { req: { url } },
    context: {},
  } as unknown as H3Event);

const session = (claims: Partial<DecodedOidcToken>) =>
  verifyOrRefreshOidcToken.mockResolvedValue({ sub: 'auth0|u', ...claims });

describe('jwt-auth community voice gate', () => {
  beforeEach(() => {
    verifyOrRefreshOidcToken.mockReset();
  });

  it('returns 401 on the mentions list without a session', async () => {
    verifyOrRefreshOidcToken.mockResolvedValue(null);
    await expect(run('/api/community/list?projectSlug=k8s')).rejects.toMatchObject({
      statusCode: 401,
    });
  });

  it('returns 403 on the mentions list for a session outside the audience', async () => {
    session({ email: 'someone@gmail.com', email_verified: true });
    await expect(run('/api/community/list?projectSlug=k8s')).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it('allows Insights group members and verified LF e-mails', async () => {
    session({ hasLfxInsightsPermission: true });
    await expect(run('/api/community/list?projectSlug=k8s')).resolves.toBeUndefined();

    session({ email: 'a@linuxfoundation.org', email_verified: true });
    await expect(run('/api/community/list?projectSlug=k8s')).resolves.toBeUndefined();
  });

  it('leaves other protected routes open to any session', async () => {
    session({ email: 'someone@gmail.com', email_verified: true });
    await expect(run('/api/collection/like')).resolves.toBeUndefined();
  });
});
