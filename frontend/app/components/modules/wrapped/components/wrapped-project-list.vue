<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <ol class="flex flex-col gap-4">
    <li
      v-for="(project, position) in props.projects"
      :key="project.slug"
      class="flex items-center gap-4 wr-in"
      :style="{ '--d': position + 1 }"
    >
      <span class="wr-display text-4xl w-8 shrink-0">{{ position + 1 }}</span>
      <lfx-avatar
        type="project"
        size="normal"
        :src="project.logoUrl"
      />
      <component
        :is="hasStory(project.slug) ? NuxtLink : 'div'"
        :to="hasStory(project.slug) ? `/wrapped/${project.slug}` : undefined"
        class="min-w-0"
      >
        <p class="text-lg font-semibold truncate">{{ project.name }}</p>
        <p class="text-sm opacity-75">{{ props.format(project) }}</p>
      </component>
    </li>
  </ol>
</template>

<script setup lang="ts">
import { resolveComponent } from 'vue';

import LfxAvatar from '~/components/uikit/avatar/avatar.vue';
import type { WrappedTopProject } from '~~/types/wrapped/wrapped.types';

import { useWrappedStoryLink } from '../composables/use-wrapped-story-link';

const props = defineProps<{
  projects: WrappedTopProject[];
  format: (project: WrappedTopProject) => string;
}>();

const NuxtLink = resolveComponent('NuxtLink');
const hasStory = useWrappedStoryLink();
</script>

<script lang="ts">
export default {
  name: 'LfxWrappedProjectList',
};
</script>
