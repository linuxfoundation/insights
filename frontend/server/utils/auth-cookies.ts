// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// Builds inline NODE_ENV=production, so only the `nuxt dev` server may drop Secure.
const secure = process.env.NODE_ENV !== 'development';

// Host-only options for the login flow cookies (auth_pkce, auth_redirect_to).
export const flowCookieOptions = {
  httpOnly: true,
  secure,
  sameSite: 'lax' as const,
  path: '/',
};

// Options for insights_oidc_token and insights_refresh_token; set and clear must match.
export const sessionCookieOptions = () => ({
  ...flowCookieOptions,
  // Production pins the domain to survive proxy host inconsistencies; elsewhere host-only.
  ...(process.env.NUXT_APP_ENV === 'production' && {
    domain: useRuntimeConfig().auth0CookieDomain,
  }),
});
