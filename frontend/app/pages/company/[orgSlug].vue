<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-org-header :organization="data" />
  <div>
    <div v-if="isLoading || data">
      <nuxt-page />
    </div>
    <div
      v-else-if="!isLoading && !data"
      class="w-full flex justify-center py-20 text-neutral-500 text-sm"
    >
      Company not found.
    </div>
  </div>
</template>

<script setup lang="ts">
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { createError, navigateTo, showError, useRoute } from 'nuxt/app';
import { storeToRefs } from 'pinia';
import { computed, onServerPrefetch, watch } from 'vue';

import LfxOrgHeader from '~/components/modules/organization/components/header.vue';
import { ORGANIZATION_PAGE_API_SERVICE } from '~/components/modules/organization/services/organization-page.api.service';
import { useOrganizationPageStore } from '~/components/modules/organization/store/organization-page.store';
import { TanstackKey } from '~/components/shared/types/tanstack';
import type { OrganizationProfile } from '~~/types/organization-page';

const route = useRoute();
const { orgSlug } = route.params;
const { organization, isOrganizationLoading } = storeToRefs(useOrganizationPageStore());

const queryClient = useQueryClient();
const queryKey = computed(() => [TanstackKey.ORGANIZATION_PAGE, orgSlug]);

const { isLoading, data, suspense, isError, error } = useQuery<OrganizationProfile>({
  queryKey,
  queryFn: ORGANIZATION_PAGE_API_SERVICE.fetchProfile(orgSlug as string),
  retry: false,
});

onServerPrefetch(async () => {
  await suspense();
  if (isError.value) {
    const statusMessage = error.value?.message || 'Company Not Found';

    if (import.meta.server) {
      throw createError({ statusCode: 404, statusMessage });
    } else {
      showError({ statusCode: 404, statusMessage });
    }
  }
  if (data.value) {
    organization.value = data.value;
  }
});

watch(
  () => data.value,
  (value) => {
    if (value) {
      organization.value = value;
    }
  },
  { immediate: true },
);

// In-app links skip the server-side redirect (server/middleware/slug-redirects.ts) for old slugs.
watch(
  () => data.value?.canonicalSlug,
  async (canonicalSlug, _previous, onCleanup) => {
    if (!import.meta.client || !canonicalSlug || canonicalSlug === orgSlug) return;
    let stopped = false;
    onCleanup(() => {
      stopped = true;
    });
    const targetKey = [TanstackKey.ORGANIZATION_PAGE, canonicalSlug];
    // A failed lookup must not leave an error that the target page would render without refetching.
    const target = await queryClient
      .fetchQuery<OrganizationProfile>({
        queryKey: targetKey,
        queryFn: ORGANIZATION_PAGE_API_SERVICE.fetchProfile(canonicalSlug),
      })
      .catch(() => {
        queryClient.removeQueries({ queryKey: targetKey, exact: true });
        return undefined;
      });
    if (stopped || route.params.orgSlug !== orgSlug || target?.canonicalSlug !== canonicalSlug) {
      return;
    }
    await navigateTo(
      {
        name: route.name,
        params: { ...route.params, orgSlug: canonicalSlug },
        query: route.query,
        hash: route.hash,
      },
      { replace: true },
    );
  },
  { immediate: true },
);

watch(
  () => isLoading.value,
  (value) => {
    isOrganizationLoading.value = value;
  },
  { immediate: true },
);
</script>
