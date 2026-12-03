// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

const protectedRoutes = [
  '/api/community/list',
  '/api/security/update',
  '/api/docs-readiness/update',
  '/api/collection/community',
  '/api/collection/like',
];

// Public report routes that don't require authentication
const publicReportRoutes = [
  '/api/report/cncf/geo-distribution',
  '/api/report/cncf/country',
  '/api/report/ai-code-tracker',
  '/api/report/agentic-ai-momentum',
  '/api/report/health-score-coverage',
];

const protectedAndPermissionRoutes = ['/api/chat'];

// Unreleased features, limited to the emails in the lfxInsightsTeam runtime config.
const insightsTeamRoutes = ['/api/wrapped'];

/** Whether jwt-auth requires a session for this path. */
export function isProtectedApiPath(url: string): boolean {
  if (publicReportRoutes.some((route) => url.startsWith(route))) {
    return false;
  }

  // Protected report routes (other /api/report endpoints)
  const isProtectedReport = url.startsWith('/api/report');
  const isProtectedVulnerabilityRoute = url.includes('/security/vulnerabilities');

  return (
    [...protectedRoutes, ...protectedAndPermissionRoutes, ...insightsTeamRoutes].some((route) =>
      url.startsWith(route),
    ) ||
    isProtectedReport ||
    isProtectedVulnerabilityRoute
  );
}

/** Whether the path also needs the LFX Insights permission claim. */
export function requiresInsightsPermission(url: string): boolean {
  return protectedAndPermissionRoutes.some((route) => url.startsWith(route));
}

/** Whether the path is limited to LFX Insights team members. */
export function requiresInsightsTeam(url: string): boolean {
  return insightsTeamRoutes.some((route) => url.startsWith(route));
}
