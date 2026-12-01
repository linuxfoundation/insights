// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { deleteCookie, getCookie, setCookie, type H3Event } from 'h3';
import jwt from 'jsonwebtoken';
import { discovery, refreshTokenGrant, tokenRevocation } from 'openid-client';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { revokeRefreshToken, signRefreshCookie, verifyOrRefreshOidcToken } from './auth-refresh';

vi.mock('h3', async (importOriginal) => ({
  ...(await importOriginal<typeof import('h3')>()),
  getCookie: vi.fn(),
  setCookie: vi.fn(),
  deleteCookie: vi.fn(),
}));
vi.mock('openid-client', () => ({
  discovery: vi.fn(async () => ({})),
  refreshTokenGrant: vi.fn(async () => ({
    id_token: 'id-token',
    expires_in: 60,
    refresh_token: 'rt-next',
  })),
  tokenRevocation: vi.fn(async () => undefined),
}));
vi.mock('jwt-decode', () => ({ jwtDecode: vi.fn(() => ({ sub: 'auth0|u', sid: 'sid-1' })) }));

const secret = 'test-secret';
const publicOverride = vi.hoisted(() => ({ value: undefined as object | undefined }));
mockNuxtImport('useRuntimeConfig', (original) => () => ({
  ...original(),
  ...(publicOverride.value && { public: publicOverride.value }),
  auth0ClientSecret: 'test-secret',
  auth0CookieDomain: 'insights.example',
  lfxAuth0TokenClaimGroupKey: 'claims',
  redisUrl: 'redis://redis:6379',
}));

// Real revocation helper over an in-memory store, so the sub and sid comparisons are exercised.
const store = new Map<string, unknown>();
vi.stubGlobal(
  'useStorage',
  vi.fn(() => ({
    getItems: async (keys: string[]) => keys.map((key) => ({ key, value: store.get(key) ?? null })),
  })),
);

let cookies: Record<string, string | undefined>;
const event = {} as H3Event;
const now = () => Math.floor(Date.now() / 1000);
const loggedInAt = now() - 3600;
const mint = (claims: object) =>
  jwt.sign(
    { sub: 'auth0|u', sid: 'sid-1', auth_time: loggedInAt, iat: now(), exp: now() + 60, ...claims },
    secret,
  );
const refreshCookie = (rt = 'rt-1') =>
  signRefreshCookie({ rt, sub: 'auth0|u', sid: 'sid-1', auth_time: loggedInAt });

beforeEach(() => {
  vi.clearAllMocks();
  store.clear();
  cookies = {};
  vi.mocked(getCookie).mockImplementation((_event, name) => cookies[name]);
});

const setCookieValue = (name: string) =>
  vi.mocked(setCookie).mock.calls.find(([, n]) => n === name)?.[2];

const expectAuthCookiesCleared = () => {
  const cleared = vi.mocked(deleteCookie).mock.calls.map(([, name]) => name);
  expect(cleared).toEqual(
    expect.arrayContaining(['insights_oidc_token', 'insights_refresh_token']),
  );
};

describe('verifyOrRefreshOidcToken back-channel revocation', () => {
  it('returns a valid, unrevoked session', async () => {
    cookies.insights_oidc_token = mint({});

    expect(await verifyOrRefreshOidcToken(event)).toMatchObject({ sid: 'sid-1' });
  });

  it('rejects a revoked session without refreshing it', async () => {
    cookies.insights_oidc_token = mint({});
    cookies.insights_refresh_token = refreshCookie();
    store.set('auth:revoked_sid:sid-1', now());

    expect(await verifyOrRefreshOidcToken(event)).toBeNull();
    expect(refreshTokenGrant).not.toHaveBeenCalled();
    expectAuthCookiesCleared();
  });

  it('judges a sub-wide logout by auth time, not by when the cookie was minted', async () => {
    cookies.insights_oidc_token = mint({ iat: now() });
    store.set('auth:revoked_sub:auth0|u', now() - 60);

    expect(await verifyOrRefreshOidcToken(event)).toBeNull();
  });

  it('refuses to refresh after a sub-wide logout once the OIDC cookie has expired', async () => {
    cookies.insights_refresh_token = refreshCookie('rt-sub');
    store.set('auth:revoked_sub:auth0|u', now() - 60);

    expect(await verifyOrRefreshOidcToken(event)).toBeNull();
    expect(refreshTokenGrant).not.toHaveBeenCalled();
    expectAuthCookiesCleared();
  });

  it('refuses to refresh a revoked sid once the OIDC cookie has expired', async () => {
    cookies.insights_refresh_token = refreshCookie('rt-sid');
    store.set('auth:revoked_sid:sid-1', now() - 60);

    expect(await verifyOrRefreshOidcToken(event)).toBeNull();
    expect(refreshTokenGrant).not.toHaveBeenCalled();
    expectAuthCookiesCleared();
  });

  it('keeps the original sid and auth time when re-minting', async () => {
    cookies.insights_refresh_token = refreshCookie('rt-keep');

    expect(await verifyOrRefreshOidcToken(event)).toMatchObject({
      sid: 'sid-1',
      auth_time: loggedInAt,
    });
    expect(refreshTokenGrant).toHaveBeenCalledWith(expect.anything(), 'rt-keep');
    expect(jwt.verify(setCookieValue('insights_oidc_token')!, secret)).toMatchObject({
      sid: 'sid-1',
      auth_time: loggedInAt,
    });
    expect(jwt.decode(setCookieValue('insights_refresh_token')!)).toMatchObject({
      typ: 'insights-refresh',
      rt: 'rt-next',
      sub: 'auth0|u',
      sid: 'sid-1',
      auth_time: loggedInAt,
    });
  });

  it.each([
    ['development', undefined],
    ['staging', undefined],
    ['production', 'insights.example'],
  ])(
    'sets and clears the session cookies for NUXT_APP_ENV=%s on domain %s',
    async (appEnv, domain) => {
      // isProduction is read at import, so load a fresh copy under the env being tested.
      vi.stubEnv('NUXT_APP_ENV', appEnv);
      vi.resetModules();
      try {
        const h3 = await import('h3');
        const fresh = await import('./auth-refresh');
        vi.mocked(h3.getCookie).mockImplementation((_event, name) => cookies[name]);

        cookies.insights_refresh_token = fresh.signRefreshCookie({
          rt: 'rt-env',
          sub: 'auth0|u',
          sid: 'sid-1',
          auth_time: loggedInAt,
        });
        await fresh.verifyOrRefreshOidcToken(event);

        cookies = { insights_oidc_token: mint({}) };
        store.set('auth:revoked_sid:sid-1', now());
        await fresh.verifyOrRefreshOidcToken(event);

        const options = [
          ...vi.mocked(h3.setCookie).mock.calls.map(([, , , cookieOptions]) => cookieOptions),
          ...vi.mocked(h3.deleteCookie).mock.calls.map(([, , cookieOptions]) => cookieOptions),
        ];
        expect(options).toHaveLength(4);
        for (const cookieOptions of options) expect(cookieOptions?.domain).toBe(domain);
      } finally {
        vi.unstubAllEnvs();
        vi.resetModules();
      }
    },
  );

  it('still refreshes a legacy raw refresh cookie', async () => {
    cookies.insights_refresh_token = 'legacy-raw-rt';

    expect(await verifyOrRefreshOidcToken(event)).toMatchObject({ sid: 'sid-1' });
    expect(refreshTokenGrant).toHaveBeenCalledWith(expect.anything(), 'legacy-raw-rt');
  });

  it('rejects a legacy refresh whose new ID token names a revoked sid', async () => {
    cookies.insights_refresh_token = 'legacy-revoked-rt';
    store.set('auth:revoked_sid:sid-1', now());

    expect(await verifyOrRefreshOidcToken(event)).toBeNull();
    expect(refreshTokenGrant).toHaveBeenCalledTimes(1);
    expect(setCookieValue('insights_oidc_token')).toBeUndefined();
    expectAuthCookiesCleared();
  });
});

describe('session and refresh cookies cannot stand in for each other', () => {
  it('rejects a refresh wrapper presented as the session cookie', async () => {
    cookies.insights_oidc_token = refreshCookie('rt-swap');

    expect(await verifyOrRefreshOidcToken(event)).toBeNull();
  });

  it('rejects a session cookie carrying the refresh purpose claim', async () => {
    cookies.insights_oidc_token = mint({ typ: 'insights-refresh' });

    expect(await verifyOrRefreshOidcToken(event)).toBeNull();
  });

  it('reads a session-key token in the refresh cookie as an opaque legacy value', async () => {
    const forged = jwt.sign(
      { typ: 'insights-refresh', rt: 'inner', sub: 'auth0|u', sid: 'sid-1', auth_time: loggedInAt },
      secret,
    );
    cookies.insights_refresh_token = forged;

    await verifyOrRefreshOidcToken(event);

    expect(refreshTokenGrant).toHaveBeenCalledWith(expect.anything(), forged);
  });

  it('does not trust an expired refresh wrapper', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(Date.now() - 31 * 24 * 60 * 60 * 1000);
    const expired = refreshCookie('rt-old');
    vi.useRealTimers();
    cookies.insights_refresh_token = expired;

    await verifyOrRefreshOidcToken(event);

    expect(refreshTokenGrant).toHaveBeenCalledWith(expect.anything(), expired);
  });
});

describe('revokeRefreshToken', () => {
  it('revokes the Auth0 refresh token carried in the cookie', async () => {
    cookies.insights_refresh_token = refreshCookie('rt-live');

    await revokeRefreshToken(event);

    expect(tokenRevocation).toHaveBeenCalledWith(expect.anything(), 'rt-live', {
      token_type_hint: 'refresh_token',
    });
  });

  it('revokes a legacy cookie that holds the raw Auth0 token', async () => {
    cookies.insights_refresh_token = 'raw-rt';

    await revokeRefreshToken(event);

    expect(tokenRevocation).toHaveBeenCalledWith(expect.anything(), 'raw-rt', {
      token_type_hint: 'refresh_token',
    });
  });

  it('reaches the Auth0 host when the domain is configured with a scheme', async () => {
    publicOverride.value = { auth0Domain: 'https://sso.example', auth0ClientId: 'client' };
    cookies.insights_refresh_token = refreshCookie('rt-live');

    await revokeRefreshToken(event);
    publicOverride.value = undefined;

    expect(discovery).toHaveBeenCalledWith(
      new URL('https://sso.example'),
      'client',
      undefined,
      undefined,
      { timeout: 5 },
    );
  });

  it('does nothing without a refresh cookie', async () => {
    await revokeRefreshToken(event);

    expect(tokenRevocation).not.toHaveBeenCalled();
  });

  it('does not throw when Auth0 rejects the revocation', async () => {
    cookies.insights_refresh_token = refreshCookie('rt-live');
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(tokenRevocation).mockRejectedValueOnce(new Error('body token=rt-live'));

    await expect(revokeRefreshToken(event)).resolves.toBeUndefined();
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain('rt-live');
    errorSpy.mockRestore();
  });
});
