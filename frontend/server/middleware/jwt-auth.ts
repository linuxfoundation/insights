// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { verifyOrRefreshOidcToken } from '../utils/auth-refresh';
import { isLocal } from '../utils/common';
import { canViewCommunityVoice } from '../utils/jwt';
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

  event.context.user = decodedToken;

  if (!isLocal && url.startsWith('/api/community/list') && !canViewCommunityVoice(decodedToken)) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' });
  }

  if (!isLocal && requiresInsightsPermission(url) && !decodedToken.hasLfxInsightsPermission) {
    throw createError({
      statusCode: 401,
      statusMessage: `User does not belong to ${config.lfxAuth0TokenClaimGroupName}`,
    });
  }
});
