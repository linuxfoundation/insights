// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { verifyOrRefreshOidcToken } from '../utils/auth-refresh';
import {
  canViewCommunityVoice,
  hasLfxInsightsPermission,
  isLfInsightsTeamMember,
} from '../utils/jwt';
import {
  isProtectedApiPath,
  requiresInsightsPermission,
  requiresInsightsTeam,
} from '../utils/protected-routes';

export default defineEventHandler(async (event) => {
  // Decode first so percent-encoded paths like /api/%77rapped can't skip the prefix checks.
  let url: string;
  try {
    url = decodeURI((getRouterParam(event, '_') || event.node.req.url || '').split('?')[0]!);
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid path' });
  }

  if (!isProtectedApiPath(url)) {
    return;
  }

  const config = useRuntimeConfig();

  // Verifies the OIDC cookie or transparently refreshes via insights_refresh_token if expired.
  const decodedToken = await verifyOrRefreshOidcToken(event);

  if (!decodedToken) {
    throw createError({
      statusCode: 401,
      statusMessage: 'Authorization header required',
    });
  }

  // Re-derive from claims so a flag minted under a laxer environment isn't trusted.
  const inInsightsGroup = hasLfxInsightsPermission(decodedToken.claims);
  const user = { ...decodedToken, hasLfxInsightsPermission: inInsightsGroup };
  event.context.user = user;

  if (url.startsWith('/api/community/list') && !canViewCommunityVoice(user)) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' });
  }

  if (requiresInsightsPermission(url) && !inInsightsGroup) {
    throw createError({
      statusCode: 401,
      statusMessage: `User does not belong to ${config.lfxAuth0TokenClaimGroupName}`,
    });
  }

  const isVerifiedTeamMember =
    decodedToken.email_verified === true && isLfInsightsTeamMember(decodedToken.email || '');
  if (requiresInsightsTeam(url) && !isVerifiedTeamMember) {
    throw createError({
      statusCode: 403,
      statusMessage: 'Available to the LFX Insights team only',
    });
  }
});
