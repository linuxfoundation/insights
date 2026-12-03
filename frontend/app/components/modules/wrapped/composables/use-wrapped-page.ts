// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { useHead, useSeoMeta } from 'nuxt/app';
import { computed } from 'vue';

import { authState } from '~~/composables/useAuth';

// Display weights are only needed on Wrapped, so they load here instead of globally.
export function useWrappedPage(title: string) {
  useHead({
    link: [
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Inter:wght@800;900&display=swap',
      },
    ],
  });
  useSeoMeta({ title, robots: 'noindex, nofollow' });

  return computed(() => import.meta.client && !!authState.value.user?.isLfInsightsTeamMember);
}
