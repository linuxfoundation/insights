<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-wrapped-story
    :slides="slides"
    :title="`${storyName} ${props.data.year} Wrapped`"
    :year="props.data.year"
    :file-name="`${props.data.collection?.slug || 'open-source'}-${props.data.year}-wrapped`"
    @close="emit('close')"
  >
    <template #default="{ slide, restart, share, downloadPdf }">
      <!-- Intro -->
      <template v-if="slide.key === 'intro'">
        <p class="wr-line text-xl wr-in">
          {{ collection ? `Across every ${collectionLabel} project` : 'Across every project on LFX Insights' }}
        </p>
        <div class="mt-auto">
          <lfx-avatar
            v-if="collection?.logoUrl"
            class="mb-6 wr-in"
            type="project"
            size="xlarge"
            :src="collection.logoUrl"
          />
          <h1
            class="wr-display wr-in"
            :class="collection ? 'text-[clamp(2.75rem,12cqw,4.5rem)]' : 'text-[clamp(3.5rem,16cqw,6rem)]'"
            style="--d: 1"
          >
            {{ storyName }}, {{ props.data.year }}
          </h1>
          <lfx-wrapped-year-grid
            class="mt-10"
            :monthly="props.data.monthly"
          />
        </div>
      </template>

      <!-- Contributions -->
      <template v-else-if="slide.key === 'contributions'">
        <p class="wr-line text-2xl wr-in">
          This year, {{ collection ? `${collectionLabel} projects` : 'open source projects' }} received
        </p>
        <div class="mt-auto">
          <p
            class="wr-display text-[clamp(4rem,19cqw,7.5rem)] wr-in"
            style="--d: 1"
          >
            <lfx-wrapped-number
              :value="totals.activityCount"
              short
            />
          </p>
          <p
            class="text-3xl font-semibold mt-3 wr-in"
            style="--d: 2"
          >
            contributions
          </p>
          <p
            v-if="activityGrowth !== null"
            class="wr-line text-xl mt-8 wr-in"
            style="--d: 3"
          >
            That's {{ activityGrowth }}% more than in {{ props.data.year - 1 }}.
          </p>
        </div>
      </template>

      <!-- People -->
      <template v-else-if="slide.key === 'people'">
        <p class="wr-display text-[clamp(4rem,19cqw,7.5rem)] wr-in">
          <lfx-wrapped-number
            :value="totals.contributorCount"
            :short="totals.contributorCount >= 1_000_000"
          />
        </p>
        <p
          class="text-3xl font-semibold mt-3 wr-in"
          style="--d: 1"
        >
          people contributed code.
        </p>
        <p
          v-if="contributorGrowth !== null"
          class="wr-line text-xl mt-4 wr-in"
          style="--d: 2"
        >
          {{ formatGrowthLine(contributorGrowth, props.data.year) }}
        </p>
        <div
          class="mt-auto wr-in"
          style="--d: 3"
        >
          <p class="wr-display text-[clamp(3rem,13cqw,5rem)]">
            <lfx-wrapped-number
              :value="totals.newContributorCount"
              :short="totals.newContributorCount >= 1_000_000"
              :delay="900"
            />
          </p>
          <p class="wr-line text-xl mt-3">
            of them contributed to {{ collection ? `${collectionLabel} projects` : 'open source' }} for the first time.
          </p>
        </div>
      </template>

      <!-- Projects and organizations -->
      <template v-else-if="slide.key === 'projects'">
        <div class="mt-auto flex flex-col gap-10">
          <div class="wr-in">
            <p class="wr-display text-[clamp(3.5rem,16cqw,6rem)]">
              <lfx-wrapped-number :value="totals.activeProjectCount" />
            </p>
            <p class="text-2xl font-semibold mt-2">projects shipped code</p>
          </div>
          <div
            class="wr-in"
            style="--d: 2"
          >
            <p class="wr-display text-[clamp(3.5rem,16cqw,6rem)]">
              <lfx-wrapped-number
                :value="totals.organizationCount"
                :delay="600"
              />
            </p>
            <p class="text-2xl font-semibold mt-2">organizations backed them</p>
            <p
              v-if="organizationGrowth !== null"
              class="wr-line text-lg mt-2 wr-in"
              style="--d: 3"
            >
              {{ formatGrowthLine(organizationGrowth, props.data.year) }}
            </p>
          </div>
        </div>
      </template>

      <!-- Busiest month -->
      <template v-else-if="slide.key === 'busiest-month' && props.data.busiestMonth">
        <p class="wr-line text-2xl wr-in">The busiest month was</p>
        <p
          class="wr-display text-[clamp(3.5rem,16cqw,6.5rem)] mt-3 wr-in"
          style="--d: 1"
        >
          {{ MONTH_NAMES[props.data.busiestMonth.month - 1] }}
        </p>
        <p
          class="wr-line text-xl mt-4 wr-in"
          style="--d: 2"
        >
          {{ formatNumber(props.data.busiestMonth.activityCount) }} contributions in a single month.
        </p>
        <lfx-wrapped-month-bars
          class="mt-auto"
          :monthly="props.data.monthly"
          :peak-month="props.data.busiestMonth.month"
        />
      </template>

      <!-- Top project lists -->
      <template v-else-if="topListCopy[slide.key]">
        <p class="wr-display text-[clamp(2.5rem,11cqw,4rem)] wr-in">{{ topListCopy[slide.key]?.title }}</p>
        <lfx-wrapped-project-list
          class="mt-auto"
          :projects="topListCopy[slide.key]?.projects || []"
          :format="topListCopy[slide.key]!.format"
        />
      </template>

      <!-- Code -->
      <template v-else-if="slide.key === 'code'">
        <p class="wr-line text-2xl wr-in">Under the hood</p>
        <div class="mt-auto flex flex-col gap-8">
          <div
            class="wr-in"
            style="--d: 1"
          >
            <p class="wr-display text-[clamp(3rem,13cqw,5rem)]">
              <lfx-wrapped-number
                :value="totals.commitCount"
                short
              />
            </p>
            <p class="text-xl font-semibold mt-1">commits</p>
          </div>
          <div
            class="wr-in"
            style="--d: 2"
          >
            <p class="wr-display text-[clamp(3rem,13cqw,5rem)]">
              <lfx-wrapped-number
                :value="totals.linesAdded"
                short
                prefix="+"
                :delay="450"
              />
            </p>
            <p class="text-xl font-semibold mt-1">lines of code added</p>
          </div>
        </div>
      </template>

      <!-- Summary -->
      <template v-else-if="slide.key === 'summary'">
        <p class="text-xl font-semibold wr-in">{{ storyName }} {{ props.data.year }} Wrapped</p>
        <lfx-wrapped-year-grid
          class="mt-6"
          small
          :monthly="props.data.monthly"
        />
        <dl class="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-4 gap-y-5 mt-8">
          <div
            v-for="(stat, position) in summaryStats"
            :key="stat.label"
            class="wr-in"
            :style="{ '--d': position * 0.5 }"
          >
            <dt class="text-sm opacity-75">{{ stat.label }}</dt>
            <dd class="wr-display text-3xl mt-1 min-w-0">{{ stat.value }}</dd>
          </div>
        </dl>
        <div
          class="mt-auto flex flex-wrap gap-3"
          data-html2canvas-ignore
        >
          <lfx-button
            type="tertiary"
            button-style="pill"
            @click="restart()"
          >
            <lfx-icon name="rotate-left" />
            Replay
          </lfx-button>
          <lfx-button
            type="tertiary"
            button-style="pill"
            @click="share()"
          >
            <lfx-icon name="share-nodes" />
            Share
          </lfx-button>
          <lfx-button
            type="tertiary"
            button-style="pill"
            @click="downloadPdf()"
          >
            <lfx-icon name="file-pdf" />
            Download PDF
          </lfx-button>
          <nuxt-link :to="{ name: LfxRoutes.WRAPPED }">
            <lfx-button
              type="tertiary"
              button-style="pill"
            >
              <lfx-icon name="gift" />
              Find your project
            </lfx-button>
          </nuxt-link>
        </div>
      </template>
    </template>
  </lfx-wrapped-story>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import { LfxRoutes } from '~/components/shared/types/routes';
import { formatNumber } from '~/components/shared/utils/formatter';
import LfxAvatar from '~/components/uikit/avatar/avatar.vue';
import LfxButton from '~/components/uikit/button/button.vue';
import LfxIcon from '~/components/uikit/icon/icon.vue';
import type { EcosystemWrapped, WrappedTopProject } from '~~/types/wrapped/wrapped.types';

import LfxWrappedMonthBars from '../components/wrapped-month-bars.vue';
import LfxWrappedNumber from '../components/wrapped-number.vue';
import LfxWrappedProjectList from '../components/wrapped-project-list.vue';
import LfxWrappedStory from '../components/wrapped-story.vue';
import LfxWrappedYearGrid from '../components/wrapped-year-grid.vue';
import {
  FOUNDATIONS_WITHOUT_GROWTH_LINE,
  MONTH_NAMES,
  type WrappedSlideConfig,
  formatGrowth,
  formatGrowthLine,
  formatSummaryCount,
  growthOverLastYear,
} from '../config/wrapped-themes';

const props = defineProps<{ data: EcosystemWrapped }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const totals = computed(() => props.data.totals);
const collection = computed(() => props.data.collection);
const storyName = computed(() => collection.value?.name || 'Open source');
// Mid-sentence the leading article reads wrong ("every The Linux Foundation project").
const collectionLabel = computed(() => collection.value?.name.replace(/^The /, '') || '');
const growthOf = (current: number, previous: number) =>
  FOUNDATIONS_WITHOUT_GROWTH_LINE.includes(props.data.collection?.slug || '')
    ? null
    : growthOverLastYear(current, previous);
const activityGrowth = computed(() => growthOf(totals.value.activityCount, totals.value.prevActivityCount));
const contributorGrowth = computed(() => growthOf(totals.value.contributorCount, totals.value.prevContributorCount));
const organizationGrowth = computed(() => growthOf(totals.value.organizationCount, totals.value.prevOrganizationCount));

const topListCopy = computed<
  Record<
    string,
    { title: string; projects: WrappedTopProject[]; format: (project: WrappedTopProject) => string } | undefined
  >
>(() => ({
  'top-activity': {
    title: 'The busiest projects',
    projects: props.data.topProjects.activity,
    format: (project) => `${formatNumber(project.value)} contributions`,
  },
  'top-newcomers': {
    title: 'Where first-timers landed',
    projects: props.data.topProjects.newContributors,
    format: (project) => `${formatNumber(project.value)} new contributors`,
  },
  'top-growth': {
    title: 'Fastest growing',
    projects: props.data.topProjects.growth,
    format: (project) => formatGrowth(project.value, props.data.year),
  },
}));

const slides = computed<WrappedSlideConfig[]>(() => {
  const { topProjects } = props.data;
  const candidates: (WrappedSlideConfig & { show: boolean })[] = [
    { key: 'intro', theme: 'ink', show: true },
    { key: 'contributions', theme: 'violet', show: true },
    { key: 'people', theme: 'emerald', show: true },
    { key: 'projects', theme: 'night', show: true },
    { key: 'busiest-month', theme: 'sky', show: !!props.data.busiestMonth },
    { key: 'top-activity', theme: 'amber', show: topProjects.activity.length > 0 },
    { key: 'top-newcomers', theme: 'rose', show: topProjects.newContributors.length > 0 },
    { key: 'top-growth', theme: 'ink', show: topProjects.growth.length > 0 },
    { key: 'code', theme: 'violet', show: totals.value.commitCount > 0 },
    { key: 'summary', theme: 'emerald', show: true },
  ];
  return candidates.filter((slide) => slide.show).map(({ key, theme }) => ({ key, theme }));
});

const summaryStats = computed(() =>
  [
    { label: 'Contributions', value: formatSummaryCount(totals.value.activityCount) },
    { label: 'Contributors', value: formatSummaryCount(totals.value.contributorCount) },
    { label: 'First-timers', value: formatSummaryCount(totals.value.newContributorCount) },
    { label: 'Active projects', value: formatSummaryCount(totals.value.activeProjectCount) },
    { label: 'Organizations', value: formatSummaryCount(totals.value.organizationCount) },
    {
      label: 'Busiest month',
      value: props.data.busiestMonth ? MONTH_NAMES[props.data.busiestMonth.month - 1] : null,
    },
  ].filter((stat): stat is { label: string; value: string } => !!stat.value),
);
</script>

<script lang="ts">
export default {
  name: 'LfxEcosystemWrapped',
};
</script>
