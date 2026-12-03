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
    session({ claims: ['lfx-insights'] });
    await expect(run('/api/community/list?projectSlug=k8s')).resolves.toBeUndefined();

    session({ email: 'a@linuxfoundation.org', email_verified: true });
    await expect(run('/api/community/list?projectSlug=k8s')).resolves.toBeUndefined();
  });

  it('leaves other protected routes open to any session', async () => {
    session({ email: 'someone@gmail.com', email_verified: true });
    await expect(run('/api/collection/like')).resolves.toBeUndefined();
  });
});

describe('jwt-auth Insights group gate', () => {
  beforeEach(() => {
    verifyOrRefreshOidcToken.mockReset();
  });

  it('allows chat for a session whose claims include the group', async () => {
    session({ claims: ['other', 'lfx-insights'] });
    await expect(run('/api/chat/stream')).resolves.toBeUndefined();
  });

  it('re-derives the group from claims instead of trusting the stored flag', async () => {
    session({ hasLfxInsightsPermission: true, claims: ['other'] });
    await expect(run('/api/chat/stream')).rejects.toMatchObject({ statusCode: 401 });

    session({ hasLfxInsightsPermission: true });
    await expect(run('/api/chat/chart')).rejects.toMatchObject({ statusCode: 401 });
  });

  it('refuses the mentions list on a stored flag alone', async () => {
    session({ hasLfxInsightsPermission: true, email: 'a@gmail.com', email_verified: true });
    await expect(run('/api/community/list?projectSlug=k8s')).rejects.toMatchObject({
      statusCode: 403,
    });
  });
});

describe('jwt-auth path handling', () => {
  beforeEach(() => {
    verifyOrRefreshOidcToken.mockReset();
  });

  it('protects percent-encoded paths like their decoded form', async () => {
    verifyOrRefreshOidcToken.mockResolvedValue(null);
    await expect(run('/api/%63hat/stream')).rejects.toMatchObject({ statusCode: 401 });
  });

  it('rejects a malformed path encoding', async () => {
    await expect(run('/api/%E0%A4%A')).rejects.toMatchObject({ statusCode: 400 });
  });

  it('leaves Wrapped public', async () => {
    verifyOrRefreshOidcToken.mockResolvedValue(null);
    await expect(run('/api/wrapped/project/k8s')).resolves.toBeUndefined();
    expect(verifyOrRefreshOidcToken).not.toHaveBeenCalled();
  });
});
