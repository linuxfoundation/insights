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
  lfxInsightsTeam: 'team@linuxfoundation.org, other@linuxfoundation.org',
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

describe('jwt-auth insights team gate', () => {
  beforeEach(() => {
    verifyOrRefreshOidcToken.mockReset();
  });

  it('returns 401 on Wrapped without a session', async () => {
    verifyOrRefreshOidcToken.mockResolvedValue(null);
    await expect(run('/api/wrapped/ecosystem')).rejects.toMatchObject({ statusCode: 401 });
  });

  it('returns 403 on Wrapped for a signed-in user outside the team', async () => {
    session({
      email: 'someone@linuxfoundation.org',
      email_verified: true,
      claims: ['lfx-insights'],
    });
    await expect(run('/api/wrapped/project/k8s')).rejects.toMatchObject({ statusCode: 403 });
  });

  it('ignores a team flag that the configured list does not back', async () => {
    session({ email: 'someone@gmail.com', email_verified: true, isLfInsightsTeamMember: true });
    await expect(run('/api/wrapped/project/k8s')).rejects.toMatchObject({ statusCode: 403 });
  });

  it('applies the gate to percent-encoded paths', async () => {
    verifyOrRefreshOidcToken.mockResolvedValue(null);
    await expect(run('/api/%77rapped/ecosystem')).rejects.toMatchObject({ statusCode: 401 });

    session({ email: 'someone@linuxfoundation.org', email_verified: true });
    await expect(run('/api/%77rapped/project/k8s')).rejects.toMatchObject({ statusCode: 403 });
  });

  it('rejects a malformed path encoding', async () => {
    await expect(run('/api/%E0%A4%A')).rejects.toMatchObject({ statusCode: 400 });
  });

  it('refuses a listed e-mail that is not verified', async () => {
    session({ email: 'other@linuxfoundation.org', email_verified: false });
    await expect(run('/api/wrapped/project/k8s')).rejects.toMatchObject({ statusCode: 403 });
  });

  it('allows verified team members listed in lfxInsightsTeam', async () => {
    session({ email: 'other@linuxfoundation.org', email_verified: true });
    await expect(run('/api/wrapped/project/k8s')).resolves.toBeUndefined();
  });
});
