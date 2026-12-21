<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div>
    <!-- Tabs -->
    <div
      v-if="!noResult"
      class="p-3 hidden sm:block"
    >
      <lfx-tabs
        v-model="tab"
        :tabs="tabs"
      />
    </div>

    <div class="flex flex-col gap-1">
      <!-- Projects -->
      <div
        v-if="tab === 'all' && props.projects.length"
        class="pt-3 px-3 text-xs font-semibold leading-5 text-neutral-400"
      >
        Projects
      </div>
      <section
        v-if="tab === 'all' || (tab === 'projects' && props.projects.length > 0)"
        class="flex flex-col gap-1"
      >
        <nuxt-link
          v-for="project of props.projects"
          :key="project.slug"
          :to="{ name: LfxRoutes.PROJECT, params: { slug: project.slug } }"
          class="px-3 py-2 rounded-md transition-all hover:bg-neutral-50 flex justify-between cursor-pointer text-sm text-neutral-900"
          :external="((route.name as string) || '').includes('repository')"
        >
          <span class="flex items-center gap-2">
            <lfx-avatar
              :src="project.logo || ''"
              size="xsmall"
              type="organization"
              class="!rounded-sm !outline-1"
              :aria-label="project.logo && project.name"
            />
            {{ project.name }}
          </span>

          <lfx-archived-tag
            v-if="project.status === 'archived'"
            :archived="true"
            label="Archived"
            type="project"
          />
        </nuxt-link>
        <div
          v-if="props.hasMoreProjects"
          class="px-3 py-1"
        >
          <lfx-button
            type="transparent"
            size="small"
            :loading="props.loadingMoreProjects"
            @click="emit('showMoreProjects')"
          >
            Show more projects
          </lfx-button>
        </div>
      </section>
      <section
        v-if="tab === 'projects' && props.projects.length === 0"
        class="px-3 py-12 flex flex-col items-center"
      >
        <lfx-icon
          name="laptop-code"
          :size="40"
          class="text-neutral-300"
        />
        <p class="pt-5 text-sm leading-5 text-neutral-500 text-center">We couldn’t find any projects with that term</p>
      </section>

      <!-- Repositories -->
      <div
        v-if="tab === 'all' && repositories.length > 0"
        class="pt-3 px-3 text-xs font-semibold leading-5 text-neutral-400"
      >
        Repositories
      </div>
      <section
        v-if="tab === 'all' || (tab === 'repositories' && repositories.length > 0)"
        class="flex flex-col gap-1"
      >
        <nuxt-link
          v-for="repository of repositories"
          :key="repository.slug"
          :to="{
            name: LfxRoutes.REPOSITORY,
            params: { name: repository.slug, slug: repository.projectSlug },
          }"
          class="px-3 py-2 rounded-md transition-all hover:bg-neutral-50 flex items-center gap-2 cursor-pointer text-sm text-neutral-900 justify-between"
        >
          <div class="flex items-center gap-2">
            <lfx-icon
              name="book"
              :size="16"
              class="text-neutral-400"
            />
            <span>{{ repository.name }}</span>
          </div>

          <lfx-archived-tag
            v-if="repository.archived || repository.excluded"
            :archived="repository.archived"
            :label="repository.archived ? 'Archived' : 'Excluded'"
          />
        </nuxt-link>
      </section>
      <section
        v-if="tab === 'repositories' && repositories.length === 0"
        class="px-3 py-12 flex flex-col items-center"
      >
        <lfx-icon
          name="book"
          :size="40"
          class="text-neutral-300"
        />
        <p class="pt-5 text-sm leading-5 text-neutral-500 text-center">
          We couldn’t find any repositories with that term
        </p>
      </section>

      <!-- Collections -->
      <div
        v-if="tab === 'all' && props.collections.length > 0"
        class="pt-3 px-3 text-xs font-semibold leading-5 text-neutral-400"
      >
        Collections
      </div>
      <section
        v-if="tab === 'all' || (tab === 'collections' && props.collections.length > 0)"
        class="flex flex-col gap-1"
      >
        <nuxt-link
          v-for="collection of props.collections"
          :key="collection.slug"
          :to="{ name: LfxRoutes.COLLECTION, params: { slug: collection.slug } }"
          class="px-3 py-2 rounded-md transition-all hover:bg-neutral-50 flex items-center gap-2 cursor-pointer text-sm text-neutral-900"
        >
          <lfx-icon
            name="rectangle-history"
            :size="16"
            class="text-neutral-400"
          />
          {{ collection.name }}
        </nuxt-link>
      </section>
      <section
        v-if="tab === 'collections' && props.collections.length === 0"
        class="px-3 py-12 flex flex-col items-center"
      >
        <lfx-icon
          name="rectangle-history"
          :size="40"
          class="text-neutral-300"
        />
        <p class="pt-5 text-sm leading-5 text-neutral-500 text-center">
          We couldn’t find any collections with that term
        </p>
      </section>

      <!-- Organizations -->
      <div
        v-if="tab === 'all' && props.organizations.length > 0"
        class="pt-3 px-3 text-xs font-semibold leading-5 text-neutral-400"
      >
        Companies
      </div>
      <section
        v-if="tab === 'all' || (tab === 'organizations' && props.organizations.length > 0)"
        class="flex flex-col gap-1"
      >
        <nuxt-link
          v-for="organization of props.organizations"
          :key="organization.slug"
          :to="{ name: LfxRoutes.ORGANIZATION, params: { orgSlug: organization.slug } }"
          class="px-3 py-2 rounded-md transition-all hover:bg-neutral-50 flex items-center gap-2 cursor-pointer text-sm text-neutral-900"
        >
          <lfx-avatar
            :src="organization.logo || ''"
            size="xsmall"
            type="organization"
            class="!rounded-sm !outline-1"
            :aria-label="organization.logo && organization.name"
          />
          {{ organization.name }}
        </nuxt-link>
      </section>
      <section
        v-if="tab === 'organizations' && props.organizations.length === 0"
        class="px-3 py-12 flex flex-col items-center"
      >
        <lfx-icon
          name="building"
          :size="40"
          class="text-neutral-300"
        />
        <p class="pt-5 text-sm leading-5 text-neutral-500 text-center">We couldn’t find any companies with that term</p>
      </section>

      <!-- No results -->
      <section
        v-if="tab === 'all' && noResult"
        class="px-3 py-12 flex flex-col items-center"
      >
        <lfx-icon
          name="face-monocle"
          :size="40"
          class="text-neutral-300"
        />
        <p class="pt-5 text-sm leading-5 text-neutral-500 text-center">
          We couldn’t find anything with that term. Please try again.
        </p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useRoute } from 'nuxt/app';

import LfxArchivedTag from '~/components/shared/components/archived-tag.vue';
import { LfxRoutes } from '~/components/shared/types/routes';
import { normalizeRepoName } from '~/components/shared/utils/helper';
import LfxAvatar from '~/components/uikit/avatar/avatar.vue';
import LfxButton from '~/components/uikit/button/button.vue';
import LfxIcon from '~/components/uikit/icon/icon.vue';
import LfxTabs from '~/components/uikit/tabs/tabs.vue';
import type { SearchCollection, SearchOrganization, SearchProject, SearchRepository } from '~~/types/search';

const props = withDefaults(
  defineProps<{
    projects: SearchProject[];
    repositories: SearchRepository[];
    collections: SearchCollection[];
    organizations: SearchOrganization[];
    hasMoreProjects?: boolean;
    loadingMoreProjects?: boolean;
  }>(),
  { hasMoreProjects: false, loadingMoreProjects: false },
);

const emit = defineEmits<{
  showMoreProjects: [];
}>();

const route = useRoute();

const tab = ref('all');

const noResult = computed(
  () =>
    !props.projects.length && !props.repositories.length && !props.collections.length && !props.organizations.length,
);

const repositories = computed(() =>
  props.repositories.map((repository) => ({
    ...repository,
    name: normalizeRepoName({
      ...repository,
      url: repository.name,
      score: 0,
      rank: 0,
    }),
  })),
);

const tabs = [
  {
    value: 'all',
    label: 'All',
  },
  {
    value: 'projects',
    label: 'Projects',
  },
  {
    value: 'repositories',
    label: 'Repositories',
  },
  {
    value: 'collections',
    label: 'Collections',
  },
  {
    value: 'organizations',
    label: 'Companies',
  },
];
</script>

<script lang="ts">
export default {
  name: 'LfxSearchResult',
};
</script>
