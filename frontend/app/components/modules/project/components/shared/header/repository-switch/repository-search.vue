<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div class="flex flex-col gap-1">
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
        placeholder="Search repositories..."
      />
      <lfx-icon
        v-if="search.length > 0"
        name="circle-xmark"
        :size="16"
        class="text-neutral-300 font-black cursor-pointer"
        @click="search = ''"
      />
    </label>

    <lfx-button
      v-if="!search && repositories.length > 1"
      type="tertiary"
      size="small"
      class="self-start"
      data-testid="select-all-repositories"
      @click="selectAll"
    >
      Select all repositories
    </lfx-button>
    <hr />
    <!-- Result -->
    <div
      v-bind="containerProps"
      class="h-[29.5rem] overflow-y-auto"
    >
      <div v-bind="wrapperProps">
        <lfx-project-repository-switch-item
          v-for="{ data } in list"
          :key="data.url"
          is-multi-select
          :selected="draftSlugs.includes(data.slug)"
          @click="handleReposChange(data)"
        >
          <div class="flex justify-between w-full">
            <div class="flex items-center gap-3">
              <lfx-icon
                name="book"
                class="text-neutral-400"
              />
              <p>
                {{ data.name }}
              </p>
            </div>

            <lfx-archived-tag
              v-if="repositoryTagLabel(data)"
              :archived="data.isArchived && !data.isUnavailable"
              :unavailable="data.isUnavailable"
              :label="repositoryTagLabel(data) ?? ''"
            />
          </div>
        </lfx-project-repository-switch-item>
        <section
          v-if="result.length === 0"
          class="px-3 py-12 flex flex-col items-center"
        >
          <lfx-icon
            name="face-monocle"
            :size="40"
            class="text-neutral-300"
          />
          <p class="pt-5 text-sm leading-5 text-neutral-500 text-center">
            We couldn’t find any repository with that term. Please try again.
          </p>
        </section>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useVirtualList } from '@vueuse/core';
import { debounce } from 'lodash-es';
import { useRouter } from 'nuxt/app';
import { storeToRefs } from 'pinia';
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';

import LfxProjectRepositorySwitchItem from '~/components/modules/project/components/shared/header/repository-switch/repository-switch-item.vue';
import {
  type RepositoryFlags,
  repositoryTagLabel,
} from '~/components/modules/project/components/shared/header/repository-switch/repository-tag-label';
import type { ProjectLinkConfig } from '~/components/modules/project/config/links';
import { useProjectStore } from '~/components/modules/project/store/project.store';
import LfxArchivedTag from '~/components/shared/components/archived-tag.vue';
import { normalizeRepoName } from '~/components/shared/utils/helper';
import LfxButton from '~/components/uikit/button/button.vue';
import LfxIcon from '~/components/uikit/icon/icon.vue';
import type { ProjectRepository } from '~~/types/project';

const REPO_SELECTION_DEBOUNCE_MS = 400;

const props = defineProps<{
  link: ProjectLinkConfig;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const router = useRouter();
// Nuxt's useRoute() here misses query updates made after the page rendered, such as the date range.
const route = router.currentRoute;

const searchInputRef = ref(null);
const search = ref('');

const { selectedRepoSlugs, projectRepos, archivedRepos, excludedRepos, unavailableRepos } =
  storeToRefs(useProjectStore());

type RepositoryItem = ProjectRepository & RepositoryFlags;

const repositories = computed<RepositoryItem[]>(() =>
  projectRepos.value.map((repo) => ({
    ...repo,
    name: normalizeRepoName(repo),
    isExcluded: excludedRepos.value.includes(repo.url),
    isArchived: archivedRepos.value.includes(repo.url),
    isUnavailable: unavailableRepos.value.includes(repo.url),
  })),
);

const result = computed<RepositoryItem[]>(() => {
  const seen = new Set<string>();
  return repositories.value
    .filter((repo) => {
      if (seen.has(repo.name)) {
        return false;
      }
      seen.add(repo.name);
      return true;
    })
    .filter((repository: RepositoryItem) => repository.name.toLowerCase().includes(search.value.toLowerCase()));
});

const { list, containerProps, wrapperProps } = useVirtualList(result, {
  itemHeight: 40,
});

// Checkboxes reflect this draft at once; the route (and every repo-dependent query) follows after a pause.
const draftSlugs = ref<string[]>([...selectedRepoSlugs.value]);
let hasPendingChanges = false;
let draftProjectSlug: string | undefined;
let lastAppliedSlugs: string | null = null;

const applySelection = () => {
  hasPendingChanges = false;
  // The user left this project while the change was pending, so it no longer applies.
  if (route.value.params.slug !== draftProjectSlug) {
    return;
  }
  const repos = draftSlugs.value;
  lastAppliedSlugs = repos.join(',');
  const routeQuery = route.value.query;
  if (repos.length === 1) {
    router.push({
      name: props.link.repoRouteName,
      params: { name: repos[0] },
      query: { ...routeQuery, repos: undefined },
    });
    emit('close');
  } else {
    router.push({
      name: props.link.projectRouteName,
      query: repos.length > 0 ? { ...routeQuery, repos: repos.join(',') } : { ...routeQuery, repos: undefined },
    });
  }
};

const scheduleApply = debounce(applySelection, REPO_SELECTION_DEBOUNCE_MS);

const updateDraft = (slugs: string[]) => {
  draftSlugs.value = slugs;
  if (!hasPendingChanges) {
    draftProjectSlug = route.value.params.slug as string | undefined;
  }
  hasPendingChanges = true;
  scheduleApply();
};

const selectAll = () => {
  updateDraft(repositories.value.map((repo) => repo.slug));
};

const handleReposChange = (repo: RepositoryItem) => {
  const slugs: string[] = repositories.value.filter((r) => r.name === repo.name).map((r) => r.slug);

  const isSelected = slugs.some((slug) => draftSlugs.value.includes(slug));
  updateDraft(isSelected ? draftSlugs.value.filter((s) => !slugs.includes(s)) : [...draftSlugs.value, ...slugs]);
};

const cancelPendingSelection = () => {
  scheduleApply.cancel();
  hasPendingChanges = false;
  draftSlugs.value = [...selectedRepoSlugs.value];
};

watch(
  () => selectedRepoSlugs.value.join(','),
  (slugs) => {
    const isOwnPush = slugs === lastAppliedSlugs;
    lastAppliedSlugs = null;
    // Our own earlier push landing mid-burst keeps the draft; any other repo change drops it.
    if (hasPendingChanges && isOwnPush) {
      return;
    }
    cancelPendingSelection();
  },
);

defineExpose({ draftSlugs, cancelPendingSelection });

onMounted(() => {
  searchInputRef.value?.focus();
});

// Closing the modal or switching tabs keeps the selection the user made.
onBeforeUnmount(() => {
  scheduleApply.flush();
});
</script>

<script lang="ts">
export default {
  name: 'LfxProjectRepositorySearch',
};
</script>
