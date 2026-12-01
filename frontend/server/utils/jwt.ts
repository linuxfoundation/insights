// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import { getCookie, getHeader, getQuery } from 'h3';
import jwt from 'jsonwebtoken';

import type { DecodedOidcToken } from '~~/types/auth/auth-jwt.types';

import { isSessionRevoked } from './backchannel-logout';

export const REFRESH_COOKIE_TYP = 'insights-refresh';

// Refresh-cookie payloads must never pass as a session, even if both cookies ever share a key.
export const isRefreshCookiePayload = (payload: object) =>
  (payload as { typ?: unknown }).typ === REFRESH_COOKIE_TYP;

/**
 * Auth middleware for static jwt - supports both Authorization header and auth query parameter
 * @param event - H3 event object
 * @returns Promise that resolves when authentication is successful or throws error
 */
export async function auth(event: H3Event): Promise<void> {
  const config = useRuntimeConfig();

  const authHeader = getHeader(event, 'authorization');
  const query = getQuery(event);
  const queryToken = query.auth as string | undefined;

  let token: string | undefined;

  if (authHeader?.startsWith('Bearer ')) {
    token = authHeader.substring(7);
  } else if (queryToken) {
    token = queryToken;
  }

  if (!token) {
    logAuthFailure(event, 'missing token');
    throw createError({
      statusCode: 401,
      statusMessage: 'Unauthorized',
    });
  }

  try {
    jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
    });
  } catch (jwtError) {
    logAuthFailure(event, jwtError instanceof Error ? jwtError.message : 'invalid token');
    throw createError({
      statusCode: 401,
      statusMessage: jwtError instanceof Error ? jwtError.message : 'Invalid JWT token',
    });
  }
}

/**
 * One JSON line per rejected request so Datadog can group failures by project.
 * The path drops the query string because callers such as Octolens pass the token there.
 */
function logAuthFailure(event: H3Event, reason: string): void {
  console.error(
    JSON.stringify({
      message: `JWT verification failed: ${reason}`,
      project: event.context.params?.slug ?? null,
      path: event.path.split('?')[0],
    }),
  );
}

/**
 * Reads the OIDC auth cookie and returns the decoded user if the token is
 * present and valid. Returns null when the cookie is missing or invalid.
 * Intended for endpoints that are publicly accessible but can personalize
 * their response when the caller is authenticated.
 */
export async function getOptionalUser(event: H3Event): Promise<DecodedOidcToken | null> {
  const oidcToken = getCookie(event, 'insights_oidc_token');
  if (!oidcToken) {
    return null;
  }

  let decoded: DecodedOidcToken;
  try {
    const config = useRuntimeConfig();
    decoded = jwt.verify(oidcToken, config.auth0ClientSecret, {
      algorithms: ['HS256'],
    }) as DecodedOidcToken;
  } catch {
    return null;
  }

  return isRefreshCookiePayload(decoded) || (await isSessionRevoked(decoded)) ? null : decoded;
}

/**
 * Checks if a JWT token contains the required group claims for LFX Insights access
 * @param token - The JWT token string
 * @returns boolean - true if user has required permissions, false otherwise
 */
export const hasLfxInsightsPermission = (claims?: string[]): boolean => {
  const config = useRuntimeConfig();
  const appEnv = config.public.appEnv;

  const isLocal = appEnv !== 'staging' && appEnv !== 'production';

  // In local we don't have SSO Groups so we should always allow to use the feature
  if (isLocal) {
    return true;
  }

  if (!claims) {
    return false;
  }

  return claims.includes(config.lfxAuth0TokenClaimGroupName);
};

export const isLfInsightsTeamMember = (email: string): boolean => {
  const config = useRuntimeConfig();

  if (!config.lfxInsightsTeam || !email) {
    return false;
  }

  const appEnv = config.public.appEnv;

  const isLocal = appEnv !== 'staging' && appEnv !== 'production';

  // In local we don't have SSO Groups so we should always allow to use the feature
  if (isLocal) {
    return true;
  }

  const lfxInsightsTeam = config.lfxInsightsTeam || '';
  return lfxInsightsTeam
    .split(',')
    .map((e) => e.trim())
    .includes(email.trim());
};

const LF_EMAIL = /@(contractor\.)?linuxfoundation\.org$/i;

/**
 * Community Voice audience: Insights group members or verified LF e-mail users.
 * The client mirrors this in isCommunityEnabled for display only.
 */
export const canViewCommunityVoice = (token: {
  hasLfxInsightsPermission?: boolean;
  email?: string;
  email_verified?: boolean;
}): boolean =>
  !!token.hasLfxInsightsPermission ||
  (token.email_verified === true && LF_EMAIL.test(token.email || ''));
