// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { getCookie, getHeader, getQuery, type H3Event } from 'h3';
import jwt from 'jsonwebtoken';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import { signRefreshCookie } from './auth-refresh';
import { auth, canViewCommunityVoice, getOptionalUser } from './jwt';

vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  getCookie: vi.fn(),
  getHeader: vi.fn(),
  getQuery: vi.fn(),
}));

mockNuxtImport('useRuntimeConfig', (original) => () => ({
  ...original(),
  auth0ClientSecret: 'test-secret',
  jwtSecret: 'webhook-secret',
  redisUrl: '',
  lfxAuth0TokenClaimGroupName: 'lfx-insights',
  lfxInsightsTeam: 'team@linuxfoundation.org',
  public: { ...original().public, appEnv: undefined },
}));

const event = {} as H3Event;
const now = () => Math.floor(Date.now() / 1000);
const withSessionCookie = (value: string) =>
  vi
    .mocked(getCookie)
    .mockImplementation((_event, name) => (name === 'insights_oidc_token' ? value : undefined));

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getOptionalUser', () => {
  it('returns the user for a valid session cookie', async () => {
    withSessionCookie(jwt.sign({ sub: 'auth0|u', iat: now(), exp: now() + 60 }, 'test-secret'));

    expect(await getOptionalUser(event)).toMatchObject({ sub: 'auth0|u' });
  });

  it('rejects a refresh wrapper presented as the session cookie', async () => {
    withSessionCookie(signRefreshCookie({ rt: 'rt', sub: 'auth0|u', sid: 's', auth_time: now() }));

    expect(await getOptionalUser(event)).toBeNull();
  });

  it('rejects a session cookie carrying the refresh purpose claim', async () => {
    withSessionCookie(
      jwt.sign({ sub: 'auth0|u', typ: 'insights-refresh', exp: now() + 60 }, 'test-secret'),
    );

    expect(await getOptionalUser(event)).toBeNull();
  });
});

describe('auth', () => {
  const webhookEvent = (token: string) => {
    vi.mocked(getQuery).mockReturnValue({ auth: token });
    return {
      path: `/api/community/korg?auth=${token}`,
      context: { params: { slug: 'korg' } },
    } as unknown as H3Event;
  };
  const loggedFailures = () => vi.mocked(console.error).mock.calls.map(([line]) => String(line));

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(getHeader).mockReturnValue(undefined);
  });

  it('accepts a token signed with the webhook secret without logging', async () => {
    await expect(auth(webhookEvent(jwt.sign({}, 'webhook-secret')))).resolves.toBeUndefined();

    expect(console.error).not.toHaveBeenCalled();
  });

  it('logs the affected project for a token signed with another secret, without the token', async () => {
    const token = jwt.sign({ iat: now() }, 'old-secret');

    await expect(auth(webhookEvent(token))).rejects.toMatchObject({ statusCode: 401 });

    const [line] = loggedFailures();
    expect(JSON.parse(line!)).toEqual({
      message: 'JWT verification failed: invalid signature',
      project: 'korg',
      path: '/api/community/korg',
    });
    expect(line).not.toContain(token.split('.')[2]);
    expect(line).not.toContain('webhook-secret');
  });

  it('logs the affected project when the token is missing', async () => {
    vi.mocked(getQuery).mockReturnValue({});
    const event = { path: '/api/community/korg', context: { params: { slug: 'korg' } } };

    await expect(auth(event as unknown as H3Event)).rejects.toMatchObject({ statusCode: 401 });

    expect(JSON.parse(loggedFailures()[0]!)).toMatchObject({
      message: 'JWT verification failed: missing token',
      project: 'korg',
    });
  });
});

describe('canViewCommunityVoice', () => {
  it.each([
    [{ hasLfxInsightsPermission: true }, true],
    [{ email: 'a@linuxfoundation.org', email_verified: true }, true],
    [{ email: 'a@contractor.linuxfoundation.org', email_verified: true }, true],
    [{ email: 'a@linuxfoundation.org', email_verified: false }, false],
    [{ email: 'a@linuxfoundation.org' }, false],
    [{ email: 'a@linuxfoundation.org.evil.com', email_verified: true }, false],
    [{ email: 'a@gmail.com', email_verified: true }, false],
    [{}, false],
  ])('%o -> %s', (token, expected) => {
    expect(canViewCommunityVoice(token)).toBe(expected);
  });
});

describe('local mode', () => {
  // isLocal is read at import, so load fresh copies under the env being tested.
  const load = async (nodeEnv: string, appEnv?: string) => {
    vi.stubEnv('NODE_ENV', nodeEnv);
    if (appEnv !== undefined) vi.stubEnv('NUXT_APP_ENV', appEnv);
    vi.resetModules();
    return { ...(await import('./common')), ...(await import('./jwt')) };
  };

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each([undefined, '', 'stagging', 'local', 'development'])(
    'is off for a built server with NUXT_APP_ENV=%j and appEnv unset',
    async (appEnv) => {
      const { isLocal, hasLfxInsightsPermission, isLfInsightsTeamMember } = await load(
        'production',
        appEnv,
      );

      expect(isLocal).toBe(false);
      expect(hasLfxInsightsPermission(undefined)).toBe(false);
      expect(hasLfxInsightsPermission(['other'])).toBe(false);
      expect(hasLfxInsightsPermission('lfx-insights-other')).toBe(false);
      expect(hasLfxInsightsPermission('lfx-insights')).toBe(true);
      expect(hasLfxInsightsPermission(['lfx-insights'])).toBe(true);
      expect(isLfInsightsTeamMember('someone@gmail.com')).toBe(false);
      expect(isLfInsightsTeamMember('team@linuxfoundation.org')).toBe(true);
    },
  );

  it('is on only under the nuxt dev server', async () => {
    const { isLocal, hasLfxInsightsPermission, isLfInsightsTeamMember } = await load(
      'development',
      'production',
    );

    expect(isLocal).toBe(true);
    expect(hasLfxInsightsPermission(undefined)).toBe(true);
    expect(isLfInsightsTeamMember('someone@gmail.com')).toBe(true);
  });
});
