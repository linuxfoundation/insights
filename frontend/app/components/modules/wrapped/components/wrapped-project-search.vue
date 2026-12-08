<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div
    ref="rootRef"
    class="wrapped-search relative"
    @keydown="onKeydown"
    @focusin="isOpen = true"
  >
    <lfx-input
      v-model="search"
      placeholder="Search for your project"
      aria-label="Search for a project"
      autocomplete="off"
      @update:model-value="onInput"
    >
      <template #prefix>
        <lfx-icon
          name="search"
          :size="20"
        />
      </template>
      <template
        v-if="loading"
        #suffix
      >
        <lfx-spinner :size="20" />
      </template>
    </lfx-input>

    <div
      v-if="showResults"
      class="absolute z-20 top-full inset-x-0 mt-2 p-2 rounded-2xl bg-white text-neutral-900 shadow-xl text-left"
    >
      <nuxt-link
        v-for="(project, position) in projects"
        :key="project.slug"
        :to="{ name: LfxRoutes.WRAPPED_PROJECT, params: { slug: project.slug } }"
        class="flex items-center gap-3 px-3 py-2.5 rounded-xl"
        :class="position === activeIndex ? 'bg-neutral-100' : ''"
        @mouseenter="activeIndex = position"
      >
        <lfx-avatar
          type="project"
          size="small"
          :src="project.logo || undefined"
        />
        <span class="text-base font-medium truncate">{{ project.name }}</span>
        <span class="ml-auto shrink-0 flex items-center gap-1.5 text-sm text-neutral-500">
          <lfx-icon
            name="gift"
            :size="14"
          />
          Open Wrapped
        </span>
      </nuxt-link>
      <p
        v-if="!projects.length"
        class="px-3 py-4 text-sm text-neutral-500"
      >
        {{
          failed
            ? 'Search is unavailable right now. Try again in a moment.'
            : `No project matches “${searchQuery}”. Try its GitHub organization or a shorter name.`
        }}
      </p>
    </div>
  </div>
</template>

<script setup lang="ts">
import { onClickOutside } from '@vueuse/core';
import { debounce } from 'lodash-es';
import { navigateTo } from 'nuxt/app';
import { computed, ref } from 'vue';

import { LfxRoutes } from '~/components/shared/types/routes';
import LfxAvatar from '~/components/uikit/avatar/avatar.vue';
import LfxIcon from '~/components/uikit/icon/icon.vue';
import LfxInput from '~/components/uikit/input/input.vue';
import LfxSpinner from '~/components/uikit/spinner/spinner.vue';
import { isWrappedExcludedProject } from '~~/config/wrapped-excluded-projects';
import type { SearchProject, SearchResults } from '~~/types/search';

const rootRef = ref<HTMLElement | null>(null);
const search = ref('');
const searchQuery = ref('');
const projects = ref<SearchProject[]>([]);
const activeIndex = ref(0);
const loading = ref(false);
const failed = ref(false);
const isOpen = ref(false);

const showResults = computed(() => isOpen.value && searchQuery.value.length > 0 && !loading.value);

let requestId = 0;

const fetchProjects = async () => {
  const query = search.value.trim();
  const current = ++requestId;
  searchQuery.value = query;
  if (!query) {
    projects.value = [];
    loading.value = false;
    return;
  }
  try {
    const result = await $fetch<SearchResults>('/api/search', {
      query: { query, excludeFoundationProjects: true },
    });
    // A slower earlier request must not overwrite the results of a newer one.
    if (current !== requestId) return;
    projects.value = result.projects.filter((project) => !isWrappedExcludedProject(project.slug));
    failed.value = false;
  } catch {
    if (current !== requestId) return;
    projects.value = [];
    failed.value = true;
  }
  activeIndex.value = 0;
  loading.value = false;
};

const debouncedFetch = debounce(fetchProjects, 300);

const onInput = () => {
  isOpen.value = true;
  loading.value = search.value.trim().length > 0;
  debouncedFetch();
};

const onKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape') {
    isOpen.value = false;
    return;
  }
  if (!showResults.value || !projects.value.length) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    activeIndex.value = (activeIndex.value + 1) % projects.value.length;
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    activeIndex.value = (activeIndex.value - 1 + projects.value.length) % projects.value.length;
  } else if (event.key === 'Enter') {
    const project = projects.value[activeIndex.value];
    if (!project) return;
    event.preventDefault();
    navigateTo({ name: LfxRoutes.WRAPPED_PROJECT, params: { slug: project.slug } });
  }
};

onClickOutside(rootRef, () => {
  isOpen.value = false;
});
</script>

<script lang="ts">
export default {
  name: 'LfxWrappedProjectSearch',
};
</script>

<style lang="scss">
// The uikit input is sized for forms, so the hero search scales it up here.
.wrapped-search .c-input {
  @apply rounded-full bg-white border-transparent px-4 shadow-xl;

  &:focus-within {
    @apply border-transparent ring-4 ring-brand-300;
  }

  input {
    @apply text-lg leading-7 py-4 px-3;
  }

  .c-input__prefix,
  .c-input__suffix {
    @apply flex items-center text-neutral-500;
  }
}
</style>
