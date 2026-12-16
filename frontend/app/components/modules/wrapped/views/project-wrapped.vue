<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-wrapped-story
    :slides="slides"
    :title="`${props.data.project.name} ${props.data.year} Wrapped`"
    :year="props.data.year"
    :file-name="`${props.data.project.slug}-${props.data.year}-wrapped`"
    @close="emit('close')"
  >
    <template #default="{ slide, restart, share, downloadPdf }">
      <!-- Intro -->
      <template v-if="slide.key === 'intro'">
        <lfx-avatar
          class="wr-in"
          type="project"
          size="xlarge"
          :src="props.data.project.logoUrl"
        />
        <div class="mt-auto">
          <p
            class="wr-line text-xl wr-in"
            style="--d: 1"
          >
            {{ props.data.year }}, in open source.
          </p>
          <h1
            class="wr-display text-[clamp(3.25rem,14cqw,5.5rem)] mt-3 wr-in"
            style="--d: 2"
          >
            {{ props.data.project.name }}
          </h1>
          <lfx-wrapped-year-grid
            class="mt-10"
            :monthly="props.data.monthly"
          />
        </div>
      </template>

      <!-- Contributions -->
      <template v-else-if="slide.key === 'contributions'">
        <p class="wr-line text-2xl wr-in">This year, {{ props.data.project.name }} received</p>
        <div class="mt-auto">
          <p
            class="wr-display text-[clamp(4rem,19cqw,7.5rem)] wr-in"
            style="--d: 1"
          >
            <lfx-wrapped-number :value="totals.activityCount" />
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
          <lfx-wrapped-number :value="totals.contributorCount" />
        </p>
        <p
          class="text-3xl font-semibold mt-3 wr-in"
          style="--d: 1"
        >
          people wrote code, reviewed and shipped.
        </p>
        <p
          v-if="contributorGrowth !== null"
          class="wr-line text-xl mt-4 wr-in"
          style="--d: 2"
        >
          {{ formatGrowthLine(contributorGrowth, props.data.year) }}
        </p>
        <div
          v-if="totals.newContributorCount > 0"
          class="mt-auto wr-in"
          style="--d: 3"
        >
          <p class="wr-display text-[clamp(3rem,13cqw,5rem)]">
            <lfx-wrapped-number
              :value="totals.newContributorCount"
              :delay="900"
            />
          </p>
          <p class="wr-line text-xl mt-3">of them made their first contribution in {{ props.data.year }}.</p>
        </div>
      </template>

      <!-- Top contributors -->
      <template v-else-if="slide.key === 'top-contributors'">
        <p class="wr-display text-[clamp(2.5rem,11cqw,4rem)] wr-in">Top contributors</p>
        <ol class="mt-auto flex flex-col gap-4">
          <li
            v-for="(person, position) in props.data.topContributors"
            :key="`${position}-${person.name}`"
            class="flex items-center gap-4 wr-in"
            :style="{ '--d': position + 1 }"
          >
            <span class="wr-display text-4xl w-8 shrink-0">{{ position + 1 }}</span>
            <lfx-avatar
              type="member"
              size="large"
              :src="person.avatar"
            />
            <div class="min-w-0">
              <p class="text-lg font-semibold truncate">{{ person.name }}</p>
              <p class="text-sm opacity-75">{{ formatNumber(person.contributionCount) }} contributions</p>
            </div>
          </li>
        </ol>
      </template>

      <!-- Organizations -->
      <template v-else-if="slide.key === 'organizations'">
        <p class="wr-display text-[clamp(4rem,19cqw,7.5rem)] wr-in">
          <lfx-wrapped-number :value="totals.organizationCount" />
        </p>
        <p
          class="text-3xl font-semibold mt-3 wr-in"
          style="--d: 1"
        >
          organizations participated.
        </p>
        <p
          v-if="organizationGrowth !== null"
          class="wr-line text-xl mt-4 wr-in"
          style="--d: 2"
        >
          {{ formatGrowthLine(organizationGrowth, props.data.year) }}
        </p>
        <div
          v-if="props.data.topOrganizations.length"
          class="mt-auto flex flex-col gap-3"
        >
          <p
            class="wr-line text-lg wr-in"
            style="--d: 3"
          >
            Leading the way
          </p>
          <div
            v-for="(organization, position) in props.data.topOrganizations"
            :key="`${position}-${organization.name}`"
            class="flex items-center gap-3 wr-in"
            :style="{ '--d': position + 4 }"
          >
            <lfx-organization-logo
              size="normal"
              :src="organization.logo"
              :alt="organization.name"
            />
            <p class="text-lg font-semibold truncate">{{ organization.name }}</p>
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

      <!-- Rhythm -->
      <template v-else-if="slide.key === 'rhythm' && props.data.rhythm">
        <p class="wr-line text-2xl wr-in">This community works like</p>
        <p
          class="wr-display text-[clamp(3.5rem,16cqw,6.5rem)] mt-3 wr-in"
          style="--d: 1"
        >
          {{ PERSONA_COPY[props.data.rhythm.persona].title }}
        </p>
        <p
          class="wr-line text-xl mt-6 wr-in"
          style="--d: 2"
        >
          {{ PERSONA_COPY[props.data.rhythm.persona].line }}
        </p>
        <div
          class="mt-auto wr-in"
          style="--d: 3"
        >
          <p class="text-sm opacity-75">Busiest slot</p>
          <p class="text-2xl font-semibold mt-1">
            {{ WEEKDAY_NAMES[props.data.rhythm.peakWeekday - 1] }}, {{ formatHour(props.data.rhythm.peakHour) }}–{{
              formatHour(props.data.rhythm.peakHour + 2)
            }}
            UTC
          </p>
          <p class="text-sm opacity-75 mt-4">Weekend share</p>
          <p class="text-2xl font-semibold mt-1">{{ Math.round(props.data.rhythm.weekendShare * 100) }}%</p>
        </div>
      </template>

      <!-- Code -->
      <template v-else-if="slide.key === 'code'">
        <p class="wr-line text-2xl wr-in">Under the hood</p>
        <div class="mt-auto flex flex-col gap-7">
          <div
            v-for="(stat, position) in codeStats"
            :key="stat.label"
            class="wr-in"
            :style="{ '--d': position + 1 }"
          >
            <p class="wr-display text-[clamp(3rem,13cqw,5rem)]">
              <lfx-wrapped-number
                :value="stat.value"
                :short="stat.value >= 1_000_000"
                :prefix="stat.prefix"
                :delay="250 + position * 200"
              />
            </p>
            <p class="text-xl font-semibold mt-1">{{ stat.label }}</p>
          </div>
        </div>
      </template>

      <!-- Reach -->
      <template v-else-if="slide.key === 'reach' && !props.data.countryCount">
        <p class="wr-line text-2xl wr-in">This year brought</p>
        <p
          class="wr-display text-[clamp(4rem,19cqw,7.5rem)] mt-3 wr-in"
          style="--d: 1"
        >
          <lfx-wrapped-number :value="props.data.starsGained || 0" />
        </p>
        <p
          class="text-3xl font-semibold mt-3 wr-in"
          style="--d: 2"
        >
          new stars
        </p>
      </template>
      <template v-else-if="slide.key === 'reach'">
        <p class="wr-line text-2xl wr-in">Contributors came from</p>
        <p
          class="wr-display text-[clamp(4rem,19cqw,7.5rem)] mt-3 wr-in"
          style="--d: 1"
        >
          <lfx-wrapped-number :value="props.data.countryCount || 0" />
        </p>
        <p
          class="text-3xl font-semibold mt-3 wr-in"
          style="--d: 2"
        >
          countries
        </p>
        <div class="mt-auto flex flex-col gap-3">
          <div
            v-for="(country, position) in props.data.topCountries"
            :key="country.code"
            class="flex items-center gap-3 wr-in"
            :style="{ '--d': position + 3 }"
          >
            <span
              class="text-2xl leading-none"
              aria-hidden="true"
              >{{ country.flag }}</span
            >
            <p class="text-lg font-semibold">{{ country.name }}</p>
            <p class="text-sm opacity-75 ml-auto">{{ formatNumber(country.count) }}</p>
          </div>
          <p
            v-if="props.data.starsGained"
            class="wr-line text-lg mt-4 wr-in"
            style="--d: 6"
          >
            And {{ formatNumber(props.data.starsGained) }} new stars on top.
          </p>
        </div>
      </template>

      <!-- Rank -->
      <template v-else-if="slide.key === 'rank' && props.data.bestRank">
        <p class="wr-line text-2xl wr-in">
          Among {{ formatNumber(props.data.bestRank.total) }} projects on LFX Insights
        </p>
        <p
          class="wr-display text-[clamp(5rem,24cqw,9rem)] mt-auto wr-in"
          style="--d: 1"
        >
          Top {{ props.data.bestRank.topPercent }}%
        </p>
        <p
          class="text-2xl font-semibold mt-4 wr-in"
          style="--d: 2"
        >
          for {{ RANK_METRIC_LABELS[props.data.bestRank.metric] }}, at #{{ formatNumber(props.data.bestRank.rank) }}.
        </p>
        <ul
          v-if="otherRanks.length"
          class="mt-8 flex flex-col gap-1 wr-in"
          style="--d: 3"
        >
          <li
            v-for="rank in otherRanks"
            :key="rank.metric"
            class="wr-line text-lg"
          >
            Top {{ rank.topPercent }}% for {{ RANK_METRIC_LABELS[rank.metric] }}
          </li>
        </ul>
      </template>

      <!-- Summary -->
      <template v-else-if="slide.key === 'summary'">
        <div class="flex items-center gap-3 wr-in">
          <lfx-avatar
            type="project"
            size="large"
            :src="props.data.project.logoUrl"
          />
          <div class="min-w-0">
            <p class="text-xl font-semibold truncate">{{ props.data.project.name }}</p>
            <p class="text-sm opacity-75">{{ props.data.year }} Wrapped</p>
          </div>
        </div>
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
              Find another project
            </lfx-button>
          </nuxt-link>
          <lfx-button
            type="transparent"
            button-style="pill"
            class="!text-[color:var(--wr-ink)]"
            @click="emit('close')"
          >
            Back to {{ props.data.project.name }}
          </lfx-button>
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
import LfxOrganizationLogo from '~/components/uikit/organization-logo/organization-logo.vue';
import type { ProjectWrapped } from '~~/types/wrapped/wrapped.types';

import LfxWrappedMonthBars from '../components/wrapped-month-bars.vue';
import LfxWrappedNumber from '../components/wrapped-number.vue';
import LfxWrappedStory from '../components/wrapped-story.vue';
import LfxWrappedYearGrid from '../components/wrapped-year-grid.vue';
import {
  MONTH_NAMES,
  PERSONA_COPY,
  RANK_METRIC_LABELS,
  WEEKDAY_NAMES,
  type WrappedSlideConfig,
  formatGrowthLine,
  formatSummaryCount,
  projectGrowthOverLastYear,
} from '../config/wrapped-themes';

const RANK_SLIDE_MAX_PERCENT = 50;
const OTHER_RANK_MAX_PERCENT = 25;

const props = defineProps<{ data: ProjectWrapped }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const totals = computed(() => props.data.totals);
const growthOf = (current: number, previous: number) =>
  projectGrowthOverLastYear(props.data.project.slug, current, previous);
const activityGrowth = computed(() => growthOf(totals.value.activityCount, totals.value.prevActivityCount));
const contributorGrowth = computed(() => growthOf(totals.value.contributorCount, totals.value.prevContributorCount));
const organizationGrowth = computed(() => growthOf(totals.value.organizationCount, totals.value.prevOrganizationCount));

const slides = computed<WrappedSlideConfig[]>(() => {
  const { data } = props;
  const candidates: (WrappedSlideConfig & { show: boolean })[] = [
    { key: 'intro', theme: 'ink', show: true },
    { key: 'contributions', theme: 'violet', show: true },
    { key: 'people', theme: 'emerald', show: data.totals.contributorCount > 0 },
    { key: 'top-contributors', theme: 'amber', show: data.topContributors.length > 0 },
    { key: 'organizations', theme: 'night', show: data.totals.organizationCount > 0 },
    { key: 'busiest-month', theme: 'sky', show: !!data.busiestMonth },
    { key: 'rhythm', theme: 'rose', show: !!data.rhythm },
    { key: 'code', theme: 'ink', show: data.totals.commitCount + data.totals.prMergedCount > 0 },
    {
      key: 'reach',
      theme: 'emerald',
      show: (data.countryCount ?? 0) > 0 || (data.starsGained ?? 0) > 0,
    },
    {
      key: 'rank',
      theme: 'amber',
      show: !!data.bestRank && data.bestRank.topPercent <= RANK_SLIDE_MAX_PERCENT,
    },
    { key: 'summary', theme: 'violet', show: true },
  ];
  return candidates.filter((slide) => slide.show).map(({ key, theme }) => ({ key, theme }));
});

const otherRanks = computed(() =>
  props.data.ranks
    .filter((rank) => rank.metric !== props.data.bestRank?.metric && rank.topPercent <= OTHER_RANK_MAX_PERCENT)
    .sort((a, b) => a.rank - b.rank)
    .slice(0, 2),
);

const codeStats = computed(() =>
  [
    { label: 'commits', value: totals.value.commitCount, prefix: '' },
    { label: 'pull requests merged', value: totals.value.prMergedCount, prefix: '' },
    { label: 'lines of code added', value: totals.value.linesAdded, prefix: '+' },
  ].filter((stat) => stat.value > 0),
);

const summaryStats = computed(() =>
  [
    { label: 'Contributions', value: formatSummaryCount(totals.value.activityCount) },
    { label: 'Contributors', value: formatSummaryCount(totals.value.contributorCount) },
    { label: 'First-timers', value: formatSummaryCount(totals.value.newContributorCount) },
    { label: 'Organizations', value: formatSummaryCount(totals.value.organizationCount) },
    {
      label: 'Busiest month',
      value: props.data.busiestMonth ? MONTH_NAMES[props.data.busiestMonth.month - 1] : null,
    },
    {
      label: 'Health score',
      value: props.data.healthScore
        ? `${Math.round(props.data.healthScore.value)}/${props.data.healthScore.max}`
        : null,
    },
  ].filter((stat): stat is { label: string; value: string } => !!stat.value),
);

const formatHour = (hour: number) => `${String(hour % 24).padStart(2, '0')}:00`;
</script>

<script lang="ts">
export default {
  name: 'LfxProjectWrapped',
};
</script>
