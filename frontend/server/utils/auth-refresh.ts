// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { createHmac } from 'node:crypto';

import type { H3Event } from 'h3';
import { getCookie, setCookie, deleteCookie } from 'h3';
import jwt from 'jsonwebtoken';
import { jwtDecode } from 'jwt-decode';
import { discovery, refreshTokenGrant, tokenRevocation } from 'openid-client';

import type { DecodedIdToken, DecodedOidcToken } from '~~/types/auth/auth-jwt.types';

import { sessionCookieOptions } from './auth-cookies';
import { isSessionRevoked } from './backchannel-logout';
import {
  hasLfxInsightsPermission,
  isLfInsightsTeamMember,
  isRefreshCookiePayload,
  REFRESH_COOKIE_TYP,
} from './jwt';

export interface RefreshResult {
  oidcToken: string;
  decoded: DecodedOidcToken;
}

interface RawRefresh {
  oidcToken: string;
  decoded: DecodedOidcToken;
  newRefreshToken?: string;
  expiresIn: number;
}

interface RefreshSession {
  rt: string;
  sub: string;
  sid?: string;
  auth_time?: number;
}

// A key derived apart from the session cookie's, so neither cookie verifies as the other.
const refreshCookieKey = () =>
  createHmac('sha256', useRuntimeConfig().auth0ClientSecret)
    .update('insights-refresh-cookie')
    .digest();

// The session rides with the refresh token so revocation can be checked without calling Auth0.
export const signRefreshCookie = (session: RefreshSession) =>
  jwt.sign({ ...session, typ: REFRESH_COOKIE_TYP }, refreshCookieKey(), {
    algorithm: 'HS256',
    expiresIn: 60 * 60 * 24 * 30,
  });

// Only a verified, unexpired wrapper counts; anything else is not a refresh cookie.
const readRefreshCookie = (value: string): RefreshSession | null => {
  try {
    const payload = jwt.verify(value, refreshCookieKey(), { algorithms: ['HS256'] });
    if (
      typeof payload === 'object' &&
      isRefreshCookiePayload(payload) &&
      typeof payload.rt === 'string' &&
      typeof payload.sub === 'string'
    ) {
      return payload as RefreshSession;
    }
  } catch {
    // Bad signature, wrong key or expired.
  }
  return null;
};

// Revokes the Auth0 refresh token held in the cookie, so a copied cookie is dead at Auth0 too.
export const revokeRefreshToken = async (event: H3Event): Promise<void> => {
  const refreshCookie = getCookie(event, 'insights_refresh_token');
  const session = refreshCookie && readRefreshCookie(refreshCookie);
  if (!session) {
    return;
  }

  const config = useRuntimeConfig();
  try {
    // Short timeout: logout waits on this, and a slow Auth0 must not stall it.
    const authConfig = await discovery(
      new URL(`https://${config.public.auth0Domain.replace(/^https?:\/\//, '')}`),
      config.public.auth0ClientId,
      undefined,
      undefined,
      { timeout: 5 },
    );
    await tokenRevocation(authConfig, session.rt, {
      token_type_hint: 'refresh_token',
    });
  } catch (error) {
    // Name only: the message can echo the request body, which holds the token.
    console.error('Refresh token revocation failed:', error instanceof Error ? error.name : error);
  }
};

// Dedup concurrent refreshes for the same refresh token to avoid races against
// Auth0 refresh-token rotation (the second concurrent call would otherwise be rejected).
const inFlightRefreshes = new Map<string, Promise<RawRefresh | null>>();

const callAuth0Refresh = async (session: RefreshSession): Promise<RawRefresh | null> => {
  const config = useRuntimeConfig();

  if (!config.auth0ClientSecret) {
    console.error('Auth0 client secret not configured for refresh');
    return null;
  }

  try {
    const authConfig = await discovery(
      new URL(`https://${config.public.auth0Domain}`),
      config.public.auth0ClientId,
    );

    const tokenResponse = await refreshTokenGrant(authConfig, session.rt);

    if (!tokenResponse.id_token) {
      console.error('Refresh token grant returned no id_token');
      return null;
    }

    const decodedIdToken = jwtDecode(tokenResponse.id_token) as DecodedIdToken;
    if (decodedIdToken.sub !== session.sub) {
      console.error('Refresh token grant returned an id_token for another subject');
      return null;
    }
    // Without a sid no back-channel logout could ever match this session.
    const sid = session.sid ?? (decodedIdToken.sid as string | undefined);
    if (!sid) {
      console.error('Refresh has no session id to bind to');
      return null;
    }
    const claims = decodedIdToken[config.lfxAuth0TokenClaimGroupKey];
    const expiresIn = tokenResponse.expires_in || 86400;

    const oidcTokenPayload = {
      sub: decodedIdToken.sub,
      name: decodedIdToken.name,
      email: decodedIdToken.email,
      picture: decodedIdToken.picture,
      email_verified: decodedIdToken.email_verified,
      updated_at: decodedIdToken.updated_at,
      // Keep the login's sid and auth_time so revocations keyed on them keep matching.
      sid,
      auth_time: session.auth_time,
      iss: config.public.auth0Domain,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + expiresIn,
      claims,
      hasLfxInsightsPermission: hasLfxInsightsPermission(claims as string[]),
      isLfInsightsTeamMember: isLfInsightsTeamMember(decodedIdToken.email || ''),
      username: decodedIdToken['https://sso.linuxfoundation.org/claims/username'] as
        | string
        | undefined,
      intercomJwt: decodedIdToken['http://lfx.dev/claims/intercom'] as string | undefined,
    };

    const oidcToken = jwt.sign(oidcTokenPayload, config.auth0ClientSecret, {
      algorithm: 'HS256',
    });

    return {
      oidcToken,
      decoded: oidcTokenPayload as DecodedOidcToken,
      newRefreshToken: tokenResponse.refresh_token,
      expiresIn,
    };
  } catch (error) {
    // Scrub: openid-client errors can carry the response body in the message,
    // which on some Auth0 failure paths includes a refresh_token field.
    const message = error instanceof Error ? error.name : 'unknown';
    console.error('Token refresh failed:', message);
    return null;
  }
};

const setRefreshedCookies = (event: H3Event, result: RawRefresh) => {
  const tokenCookieOptions = {
    ...sessionCookieOptions(),
    maxAge: result.expiresIn,
  };

  setCookie(event, 'insights_oidc_token', result.oidcToken, tokenCookieOptions);

  if (result.newRefreshToken) {
    const { sub, sid, auth_time } = result.decoded;
    const refreshCookie = signRefreshCookie({ rt: result.newRefreshToken, sub, sid, auth_time });
    setCookie(event, 'insights_refresh_token', refreshCookie, {
      ...tokenCookieOptions,
      maxAge: 60 * 60 * 24 * 30,
    });
  }
};

const clearAuthCookies = (event: H3Event) => {
  const cookieOptions = sessionCookieOptions();
  deleteCookie(event, 'insights_oidc_token', cookieOptions);
  deleteCookie(event, 'insights_refresh_token', cookieOptions);
};

/**
 * Attempts to refresh the OIDC token using the insights_refresh_token cookie.
 * On success: re-issues insights_oidc_token (and rotated refresh token) cookies on the event response.
 * On failure: clears auth cookies and returns null.
 */
export const refreshOidcToken = async (event: H3Event): Promise<RefreshResult | null> => {
  const refreshCookie = getCookie(event, 'insights_refresh_token');
  if (!refreshCookie) {
    return null;
  }

  const parsed = readRefreshCookie(refreshCookie);
  // Unknown login time counts as older than any account-wide logout.
  const session = parsed && { ...parsed, auth_time: parsed.auth_time ?? 0 };
  if (!session || (await isSessionRevoked(session))) {
    clearAuthCookies(event);
    return null;
  }
  const { rt } = session;

  let promise = inFlightRefreshes.get(rt);
  if (!promise) {
    promise = callAuth0Refresh(session).finally(() => {
      inFlightRefreshes.delete(rt);
    });
    inFlightRefreshes.set(rt, promise);
  }

  const result = await promise;

  if (!result || (await isSessionRevoked(result.decoded))) {
    clearAuthCookies(event);
    return null;
  }

  setRefreshedCookies(event, result);

  return {
    oidcToken: result.oidcToken,
    decoded: result.decoded,
  };
};

/**
 * Verifies the OIDC cookie. If missing, expired, or invalid, transparently attempts a refresh
 * using the refresh token cookie. Returns the decoded payload, or null when no valid session
 * can be re-established.
 */
export const verifyOrRefreshOidcToken = async (
  event: H3Event,
): Promise<DecodedOidcToken | null> => {
  const config = useRuntimeConfig();
  const oidcToken = getCookie(event, 'insights_oidc_token');

  if (oidcToken && config.auth0ClientSecret) {
    try {
      const decoded = jwt.verify(oidcToken, config.auth0ClientSecret, {
        algorithms: ['HS256'],
      }) as DecodedOidcToken;

      // Cookies minted before username/intercomJwt were embedded carry the raw
      // original_id_token instead (never present in new tokens). Treat those as stale
      // and fall through to refresh so the cookie is re-minted with the new claims.
      // Removable once all pre-deploy tokens have expired.
      if (!('original_id_token' in decoded) && !isRefreshCookiePayload(decoded)) {
        if (await isSessionRevoked(decoded)) {
          clearAuthCookies(event);
          return null;
        }
        return decoded;
      }
    } catch (error) {
      // Token expired or otherwise invalid — fall through to refresh.
      if (!(error instanceof jwt.TokenExpiredError)) {
        console.error('OIDC token verify failed, attempting refresh:', error);
      }
    }
  }

  const refreshed = await refreshOidcToken(event);
  return refreshed?.decoded ?? null;
};
