<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-project-header :project="data" />
  <div>
    <div v-if="isLoading || projectIsOnboarded">
      <nuxt-page :page-key="route.fullPath" />
    </div>
    <div
      v-else-if="!isLoading && !projectIsOnboarded"
      class="w-full flex justify-center py-20 text-neutral-500 text-sm"
    >
      This project hasn't been onboarded to LFX Insights.
    </div>
  </div>
</template>

<script setup lang="ts">
import { useQuery } from '@tanstack/vue-query';
import { createError, showError, useRoute } from 'nuxt/app';
import { storeToRefs } from 'pinia';
import { computed, onServerPrefetch, watch } from 'vue';

import LfxProjectHeader from '~/components/modules/project/components/shared/header.vue';
import { PROJECT_API_SERVICE } from '~/components/modules/project/services/project.api.service';
import { processProjectParams, projectParamsSetter } from '~/components/modules/project/services/project.query.service';
import {
  useProjectStore,
  defaultTimeRangeKey,
  defaultDateOption,
} from '~/components/modules/project/store/project.store';
import { TanstackKey } from '~/components/shared/types/tanstack';
import { useQueryParam } from '~/components/shared/utils/query-param';
import { useRichSchema } from '~~/composables/useRichSchema';
import type { Project } from '~~/types/project';

const route = useRoute();
const { slug } = route.params;
const { project, isProjectLoading, selectedTimeRangeKey, startDate, endDate, collaborationSet } =
  storeToRefs(useProjectStore());

const { getProjectSchema } = useRichSchema();

const { queryParams } = useQueryParam(processProjectParams, projectParamsSetter);
const queryKey = computed(() => [TanstackKey.PROJECT, slug]);

const { isLoading, data, suspense, isError, error } = useQuery<Project>({
  queryKey,
  queryFn: PROJECT_API_SERVICE.fetchProject(slug as string),
  retry: false,
});

const projectIsOnboarded = computed(() => !!project.value?.contributorCount || !!project.value?.organizationCount);

onServerPrefetch(async () => {
  await suspense();
  // Watchers don't re-fire during SSR, so sync the store flag the client will hydrate with.
  isProjectLoading.value = isLoading.value;
  if (isError.value) {
    // A throttled fetch says nothing about the project, so answer 503 instead of "not onboarded".
    const throttled = (error.value as { statusCode?: number })?.statusCode === 429;
    const statusCode = throttled ? 503 : 404;
    const statusMessage = throttled ? 'Service temporarily unavailable' : error.value?.message || 'Project Not Found';

    if (import.meta.server) {
      throw createError({ statusCode, statusMessage });
    } else {
      showError({ statusCode, statusMessage });
    }
  }
  if (data.value) {
    project.value = data.value;
  }
});

watch(
  () => data.value,
  (value) => {
    if (value) {
      // reset time range if project changes
      if (project.value?.id !== value.id) {
        selectedTimeRangeKey.value = defaultTimeRangeKey;
        startDate.value = defaultDateOption?.startDate || null;
        endDate.value = defaultDateOption?.endDate || null;

        queryParams.value = {
          timeRange: selectedTimeRangeKey.value,
          start: startDate.value,
          end: endDate.value,
        };
      }

      project.value = value;
      collaborationSet.value = [];
    }
  },
  { immediate: true },
);

watch(
  () => isLoading.value,
  (value) => {
    isProjectLoading.value = value;
  },
  { immediate: true },
);

// Add rich schema for the project
useHead(getProjectSchema(project));
</script>
