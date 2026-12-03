// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { useQuery } from '@tanstack/vue-query';
import { type ComputedRef, computed } from 'vue';

import { TanstackKey } from '~/components/shared/types/tanstack';
import type { EcosystemWrapped, ProjectWrapped } from '~~/types/wrapped/wrapped.types';

class WrappedApiService {
  // enabled waits for client-side auth, since the team-only routes need the session cookie.
  fetchProjectWrapped(slug: ComputedRef<string>, enabled: ComputedRef<boolean>) {
    return useQuery<ProjectWrapped>({
      queryKey: computed(() => [TanstackKey.WRAPPED_PROJECT, slug.value]),
      queryFn: () => $fetch<ProjectWrapped>(`/api/wrapped/project/${slug.value}`),
      enabled,
      retry: false,
    });
  }

  fetchEcosystemWrapped(enabled: ComputedRef<boolean>) {
    return useQuery<EcosystemWrapped>({
      queryKey: [TanstackKey.WRAPPED_ECOSYSTEM],
      queryFn: () => $fetch<EcosystemWrapped>('/api/wrapped/ecosystem'),
      enabled,
      retry: false,
    });
  }
}

export const WRAPPED_API_SERVICE = new WrappedApiService();
