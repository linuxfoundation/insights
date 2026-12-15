<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div class="flex flex-col gap-6">
    <lfx-wrapped-widget
      v-if="showWrapped"
      :slug="project.slug"
      :name="project.name"
    />
    <lfx-badges />
    <lfx-project-about-section-loading :is-loading="isProjectLoading">
      <lfx-project-about-software-value />
    </lfx-project-about-section-loading>
    <lfx-project-about-section-loading :is-loading="isProjectLoading">
      <lfx-tags-and-languages />
    </lfx-project-about-section-loading>
    <lfx-project-about-section-loading :is-loading="isProjectLoading">
      <lfx-licenses />
    </lfx-project-about-section-loading>
    <lfx-project-about-section-loading :is-loading="isProjectLoading">
      <lfx-links />
      <lfx-project-about-section-connected-platforms />
    </lfx-project-about-section-loading>
    <lfx-project-docs-readiness-tile v-if="!isProjectLoading && project?.isLF" />
    <!-- <lfx-associated-organization /> -->
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { computed, onServerPrefetch } from 'vue';

import LfxBadges from '~/components/modules/badges/components/badges.vue';
import LfxProjectAboutSectionConnectedPlatforms from '~/components/modules/project/components/overview/about-section/connected-platforms.vue';
import LfxWrappedWidget from '~/components/modules/wrapped/components/wrapped-widget.vue';
import { WRAPPED_API_SERVICE } from '~/components/modules/wrapped/services/wrapped.api.service';
import { useProjectStore } from '~~/app/components/modules/project/store/project.store';
import { isWrappedExcludedProject } from '~~/config/wrapped-excluded-projects';

import LfxProjectAboutSectionLoading from './about-section/about-section-loading.vue';
import LfxProjectAboutSoftwareValue from './about-section/about-software-value.vue';
import LfxLicenses from './about-section/licenses.vue';
import LfxLinks from './about-section/links.vue';
import LfxTagsAndLanguages from './about-section/tags-ang-languages.vue';
import LfxProjectDocsReadinessTile from './docs-readiness-tile.vue';

const { isProjectLoading, project } = storeToRefs(useProjectStore());

const {
  data: excludedProjects,
  isError: excludedProjectsFailed,
  suspense: excludedProjectsSuspense,
} = WRAPPED_API_SERVICE.fetchWrappedExcludedProjects();

onServerPrefetch(async () => {
  await excludedProjectsSuspense();
});

// Waits for the list so the card never flashes on an excluded project; the static list covers an outage.
const showWrapped = computed(() => {
  if (!project.value || isWrappedExcludedProject(project.value.slug)) return false;
  if (excludedProjects.value) return !excludedProjects.value.includes(project.value.slug.toLowerCase());
  return excludedProjectsFailed.value;
});
</script>

<script lang="ts">
export default {
  name: 'LfxProjectAboutSection',
};
</script>
