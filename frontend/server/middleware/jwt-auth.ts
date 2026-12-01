// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { verifyOrRefreshOidcToken } from '../utils/auth-refresh';
import { canViewCommunityVoice, hasLfxInsightsPermission } from '../utils/jwt';
import { isProtectedApiPath, requiresInsightsPermission } from '../utils/protected-routes';

export default defineEventHandler(async (event) => {
  const url = getRouterParam(event, '_') || event.node.req.url || '';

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
  event.context.user = { ...decodedToken, hasLfxInsightsPermission: inInsightsGroup };

  if (
    url.startsWith('/api/community/list') &&
    !canViewCommunityVoice({ ...decodedToken, hasLfxInsightsPermission: inInsightsGroup })
  ) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' });
  }

  if (requiresInsightsPermission(url) && !inInsightsGroup) {
    throw createError({
      statusCode: 401,
      statusMessage: `User does not belong to ${config.lfxAuth0TokenClaimGroupName}`,
    });
  }
});
