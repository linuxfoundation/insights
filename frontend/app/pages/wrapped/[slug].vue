<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-project-wrapped
    v-if="data"
    :data="data"
    @close="close()"
  />
  <lfx-wrapped-page-state
    v-else
    :loading="!error"
    :message="errorMessage"
    :back-to="projectPath"
    back-label="Back to the project"
  />
</template>

<script setup lang="ts">
import { navigateTo, useRoute } from 'nuxt/app';
import { computed } from 'vue';

import LfxWrappedPageState from '~/components/modules/wrapped/components/wrapped-page-state.vue';
import { useWrappedPage } from '~/components/modules/wrapped/composables/use-wrapped-page';
import { WRAPPED_API_SERVICE } from '~/components/modules/wrapped/services/wrapped.api.service';
import LfxProjectWrapped from '~/components/modules/wrapped/views/project-wrapped.vue';
import { LfxRoutes } from '~/components/shared/types/routes';
import { isWrappedExcludedProject } from '~~/config/wrapped-excluded-projects';

definePageMeta({
  layout: false,
  // Projects without a Wrapped story send their visitors to the Wrapped discovery page.
  middleware: async (to) => {
    // The server already ran this check for the first page load.
    if (import.meta.client && useNuxtApp().isHydrating) return;
    const slug = (to.params.slug as string).toLowerCase();
    const excluded = await $fetch<string[]>('/api/wrapped/excluded-projects').catch(() => null);
    if (excluded ? excluded.includes(slug) : isWrappedExcludedProject(slug)) {
      return navigateTo({ name: LfxRoutes.WRAPPED }, { redirectCode: 302, replace: true });
    }
  },
});

const route = useRoute();
const slug = computed(() => route.params.slug as string);
const projectPath = computed(() => `/project/${slug.value}`);

useWrappedPage('2026 Wrapped | LFX Insights');
const { data, error } = WRAPPED_API_SERVICE.fetchProjectWrapped(slug);

const errorMessage = computed(() =>
  (error.value as { statusCode?: number } | null)?.statusCode === 404
    ? 'This project has no 2026 contributions yet, so there is nothing to wrap.'
    : 'Wrapped could not load. Refresh the page to try again.',
);

const close = () => navigateTo(projectPath.value);
</script>
