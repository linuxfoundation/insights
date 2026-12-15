// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { useQuery } from '@tanstack/vue-query';
import { type ComputedRef, computed } from 'vue';

import { TanstackKey } from '~/components/shared/types/tanstack';
import type {
  EcosystemWrapped,
  ProjectWrapped,
  WrappedFoundation,
} from '~~/types/wrapped/wrapped.types';

class WrappedApiService {
  fetchProjectWrapped(slug: ComputedRef<string>) {
    return useQuery<ProjectWrapped>({
      queryKey: computed(() => [TanstackKey.WRAPPED_PROJECT, slug.value]),
      queryFn: () => $fetch<ProjectWrapped>(`/api/wrapped/project/${slug.value}`),
      retry: false,
    });
  }

  fetchFoundationWrapped(slug: ComputedRef<string>) {
    return useQuery<EcosystemWrapped>({
      queryKey: computed(() => [TanstackKey.WRAPPED_FOUNDATION, slug.value]),
      queryFn: () =>
        $fetch<EcosystemWrapped>(`/api/wrapped/foundation/${encodeURIComponent(slug.value)}`),
      retry: false,
    });
  }

  fetchWrappedFoundations() {
    return useQuery<WrappedFoundation[]>({
      queryKey: [TanstackKey.WRAPPED_FOUNDATIONS],
      queryFn: () => $fetch<WrappedFoundation[]>('/api/wrapped/foundations'),
      retry: false,
    });
  }

  fetchWrappedExcludedProjects() {
    return useQuery<string[]>({
      queryKey: [TanstackKey.WRAPPED_EXCLUDED_PROJECTS],
      queryFn: () => $fetch<string[]>('/api/wrapped/excluded-projects'),
      retry: false,
    });
  }

  fetchEcosystemWrapped() {
    return useQuery<EcosystemWrapped>({
      queryKey: [TanstackKey.WRAPPED_ECOSYSTEM],
      queryFn: () => $fetch<EcosystemWrapped>('/api/wrapped/ecosystem'),
      retry: false,
    });
  }
}

export const WRAPPED_API_SERVICE = new WrappedApiService();
