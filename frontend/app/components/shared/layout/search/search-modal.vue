<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-modal v-model="isModalOpen">
    <div class="p-1">
      <!-- Search input -->
      <label class="flex items-center justify-between px-3 py-2 gap-2">
        <lfx-icon
          name="search"
          :size="16"
          class="text-neutral-400"
        />
        <input
          ref="searchInputRef"
          v-model="search"
          type="text"
          class="!outline-none !shadow-none flex-grow text-sm text-neutral-900 leading-5"
          placeholder="Search projects, repositories, collections, or companies..."
          @input="triggerSearch"
        />
        <lfx-icon
          v-if="search.length > 0"
          name="circle-xmark"
          :size="16"
          class="text-neutral-300 font-black cursor-pointer"
          @click="search = ''"
        />
      </label>

      <!-- Result -->
      <div
        v-if="search.length && searchQuery.length > 0"
        class="border-t border-neutral-100 pt-1"
      >
        <div
          v-if="loading"
          class="flex items-center justify-between h-32 py-1"
        >
          <lfx-spinner
            :size="40"
            class="text-neutral-300"
          />
        </div>
        <!-- Results -->
        <lfx-search-result
          v-else
          :projects="projects"
          :repositories="repositories"
          :collections="collections"
          :organizations="organizations"
          :has-more-projects="hasMoreProjects"
          :loading-more-projects="loadingMoreProjects"
          @show-more-projects="fetchMoreProjects"
        />
      </div>
    </div>
  </lfx-modal>
</template>

<script setup lang="ts">
import { debounce } from 'lodash-es';
import { computed, onMounted, ref } from 'vue';

import LfxSearchResult from '~/components/shared/layout/search/search-result.vue';
import LfxIcon from '~/components/uikit/icon/icon.vue';
import LfxModal from '~/components/uikit/modal/modal.vue';
import LfxSpinner from '~/components/uikit/spinner/spinner.vue';
import type {
  SearchCollection,
  SearchOrganization,
  SearchProject,
  SearchRepository,
  SearchResults,
} from '~~/types/search';

const props = defineProps<{ modelValue: boolean }>();
const emit = defineEmits<{ (e: 'update:modelValue', value: boolean): void }>();

const isModalOpen = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

const searchInputRef = ref(null);
const search = ref<string>('');
const searchQuery = ref<string>('');
const loading = ref<boolean>(false);
const projects = ref<SearchProject[]>([]);
const repositories = ref<SearchRepository[]>([]);
const collections = ref<SearchCollection[]>([]);
const organizations = ref<SearchOrganization[]>([]);
const hasMoreProjects = ref<boolean>(false);
const loadingMoreProjects = ref<boolean>(false);

const projectPageSize = 10;
const projectLimit = ref<number>(projectPageSize);
let searchRequestId = 0;

const fetchSearchResults = () => {
  searchQuery.value = search.value;
  if (searchQuery.value.length === 0) {
    return;
  }
  projectLimit.value = projectPageSize;
  const requestId = ++searchRequestId;
  loadingMoreProjects.value = false;
  loading.value = true;
  (
    $fetch('/api/search', {
      query: { query: searchQuery.value },
    }) as Promise<SearchResults>
  )
    .then((res: SearchResults) => {
      // A newer search or Show more superseded this request.
      if (requestId !== searchRequestId) {
        return;
      }
      projects.value = res.projects;
      hasMoreProjects.value = !!res.hasMoreProjects;
      repositories.value = res.repositories;
      collections.value = res.collections;
      organizations.value = res.organizations;
    })
    .catch(() => {
      if (requestId !== searchRequestId) {
        return;
      }
      projects.value = [];
      hasMoreProjects.value = false;
      repositories.value = [];
      collections.value = [];
      organizations.value = [];
    })
    .finally(() => {
      if (requestId === searchRequestId) {
        loading.value = false;
      }
    });
};

const fetchMoreProjects = () => {
  const requestId = ++searchRequestId;
  const nextLimit = projectLimit.value + projectPageSize;
  loadingMoreProjects.value = true;
  (
    $fetch('/api/search', {
      query: { query: searchQuery.value, projectLimit: nextLimit },
    }) as Promise<SearchResults>
  )
    .then((res: SearchResults) => {
      // A newer search or Show more superseded this request.
      if (requestId !== searchRequestId) {
        return;
      }
      projectLimit.value = nextLimit;
      projects.value = res.projects;
      hasMoreProjects.value = !!res.hasMoreProjects;
    })
    .catch(() => {
      // Keep the button so the user can retry.
    })
    .finally(() => {
      if (requestId === searchRequestId) {
        loadingMoreProjects.value = false;
      }
    });
};

const triggerSearch = debounce(fetchSearchResults, 300);

onMounted(() => {
  searchInputRef.value?.focus();
});
</script>

<script lang="ts">
export default {
  name: 'LfxSearchModal',
};
</script>
