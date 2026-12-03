// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { until } from '@vueuse/core';
import { defineNuxtRouteMiddleware, navigateTo } from 'nuxt/app';

import { authState, isAuthReady } from '~~/composables/useAuth';

// Auth resolves client-side only, so the server render passes and the client decides.
export default defineNuxtRouteMiddleware(async (to) => {
  if (import.meta.server) return;

  await until(isAuthReady).toBe(true);

  if (!authState.value.user?.isLfInsightsTeamMember) {
    const slug = to.params.slug as string | undefined;
    // Full load: the project page's OG image setup can't run during a client-side redirect.
    return navigateTo(slug ? `/project/${slug}` : '/', { replace: true, external: true });
  }
});
