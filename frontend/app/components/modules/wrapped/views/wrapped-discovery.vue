<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div
    class="wrapped-discovery min-h-dvh bg-brand-900 text-white"
    :style="{ '--wr-ink': heroTheme.ink }"
  >
    <header class="mx-auto max-w-6xl px-6 py-5 flex items-center justify-between">
      <nuxt-link to="/">
        <!-- The filter turns the standard two-color logo solid white for the dark background. -->
        <img
          src="~/assets/images/logo.svg"
          alt="LFX Insights"
          class="h-6 w-auto brightness-0 invert"
          width="176"
          height="24"
        />
      </nuxt-link>
      <nuxt-link to="/">
        <lfx-button
          type="tertiary"
          button-style="pill"
          size="small"
        >
          Back to LFX Insights
        </lfx-button>
      </nuxt-link>
    </header>

    <main class="mx-auto max-w-6xl px-6 pb-24">
      <!-- Hero -->
      <section class="pt-12 md:pt-20 max-w-3xl mx-auto text-center">
        <p class="inline-flex items-center gap-2 text-sm font-semibold text-brand-300 wr-in">
          <lfx-icon
            name="gift"
            :size="16"
          />
          LFX Insights {{ WRAPPED_YEAR }} Wrapped
        </p>
        <h1
          class="wr-display text-[clamp(3rem,9vw,6rem)] mt-5 wr-in"
          style="--d: 1"
        >
          Your project's year in open source
        </h1>
        <p
          class="wr-line text-xl md:text-2xl mt-6 opacity-90 wr-in"
          style="--d: 2"
        >
          <template v-if="props.data">
            {{ formatNumber(props.data.totals.activeProjectCount) }} projects have a {{ WRAPPED_YEAR }} story. Find
            yours.
          </template>
          <template v-else>Every project on LFX Insights has a {{ WRAPPED_YEAR }} story. Find yours.</template>
        </p>
        <lfx-wrapped-project-search
          class="mt-10 z-10 wr-in"
          style="--d: 3"
        />
        <p
          class="mt-5 flex flex-wrap items-center justify-center gap-2 text-sm wr-in"
          style="--d: 4"
        >
          <span class="opacity-70">Popular:</span>
          <nuxt-link
            v-for="project in POPULAR_WRAPPED_PROJECTS"
            :key="project.slug"
            :to="{ name: LfxRoutes.WRAPPED_PROJECT, params: { slug: project.slug } }"
            class="rounded-full border border-white/25 px-3 py-1 font-medium transition-colors hover:bg-white/10"
          >
            {{ project.name }}
          </nuxt-link>
        </p>
      </section>

      <!-- Ecosystem story -->
      <section
        v-if="props.data"
        class="mt-20 md:mt-28"
      >
        <nuxt-link
          :to="{ name: LfxRoutes.WRAPPED_ECOSYSTEM }"
          class="wrapped-discovery__feature group grid md:grid-cols-2 gap-8 md:gap-12 rounded-3xl p-7 md:p-12"
          :style="{ background: heroTheme.background, color: heroTheme.ink }"
        >
          <div class="flex flex-col">
            <p class="wr-line text-lg">Across every project on LFX Insights</p>
            <h2 class="wr-display text-[clamp(2.75rem,7vw,5rem)] mt-3">Open source, {{ props.data.year }}</h2>
            <lfx-wrapped-year-grid
              class="mt-8"
              :monthly="props.data.monthly"
            />
          </div>
          <div class="flex flex-col">
            <dl class="grid grid-cols-2 gap-x-6 gap-y-7">
              <div
                v-for="stat in ecosystemStats"
                :key="stat.label"
              >
                <dd class="wr-display text-[clamp(2.25rem,5vw,3.5rem)]">{{ stat.value }}</dd>
                <dt class="text-sm mt-2 opacity-75">{{ stat.label }}</dt>
              </div>
            </dl>
            <p class="mt-10 md:mt-auto pt-2 inline-flex items-center gap-2 text-base font-semibold">
              <span class="flex items-center justify-center size-10 rounded-full bg-white text-brand-800">
                <lfx-icon
                  name="play"
                  type="solid"
                  :size="14"
                />
              </span>
              Watch the story
            </p>
          </div>
        </nuxt-link>
      </section>

      <!-- Foundations -->
      <section class="mt-20 md:mt-28">
        <h2 class="wr-display text-[clamp(2rem,5vw,3.25rem)]">Foundations</h2>
        <p class="wr-line text-lg mt-3 opacity-80">Every project of a foundation, in one story.</p>
        <div class="mt-8 flex flex-wrap items-center gap-3">
          <nuxt-link
            :to="foundationWrappedRoute(LINUX_FOUNDATION_COLLECTION_SLUG)"
            class="rounded-full bg-white px-5 py-2.5 text-base font-semibold text-brand-900 transition-transform hover:scale-105"
          >
            The Linux Foundation
          </nuxt-link>
          <nuxt-link
            v-for="foundation in POPULAR_WRAPPED_FOUNDATIONS"
            :key="foundation.slug"
            :to="foundationWrappedRoute(foundation.slug)"
            class="rounded-full border border-white/25 px-5 py-2.5 text-base font-medium transition-colors hover:bg-white/10"
          >
            {{ foundation.name }}
          </nuxt-link>
        </div>
      </section>

      <!-- Examples -->
      <section class="mt-20 md:mt-28">
        <h2 class="wr-display text-[clamp(2rem,5vw,3.25rem)]">Start with these</h2>
        <p class="wr-line text-lg mt-3 opacity-80">Projects that stood out in {{ WRAPPED_YEAR }}.</p>
        <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mt-8">
          <template v-if="props.data">
            <lfx-wrapped-example-card
              v-for="example in examples"
              :key="example.project.slug"
              :example="example"
            />
          </template>
          <template v-else-if="props.loading">
            <lfx-skeleton
              v-for="placeholder in 8"
              :key="placeholder"
              class="!h-auto aspect-[4/5] !rounded-3xl !bg-white/10"
            />
          </template>
        </div>
        <p
          v-if="!props.data && !props.loading"
          class="mt-8 text-base opacity-80"
        >
          The examples could not load. Search still works, or refresh the page to try again.
        </p>
      </section>

      <!-- How it works -->
      <section class="mt-20 md:mt-28 grid md:grid-cols-3 gap-8">
        <div
          v-for="step in STEPS"
          :key="step.title"
        >
          <lfx-icon
            :name="step.icon"
            :size="24"
            class="text-brand-300"
          />
          <h3 class="text-xl font-semibold mt-4">{{ step.title }}</h3>
          <p class="wr-line text-base mt-2 opacity-80">{{ step.text }}</p>
        </div>
      </section>
    </main>

    <footer class="mx-auto max-w-6xl px-6 pb-12">
      <div class="border-t border-white/15 pt-8">
        <client-only>
          <!-- The shared LFX footer carries the official legal text and links, as in the site footer. -->
          <lfx-footer class="wrapped-discovery__legal" />
        </client-only>
      </div>
    </footer>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import { LfxRoutes } from '~/components/shared/types/routes';
import { formatNumber, formatNumberShort } from '~/components/shared/utils/formatter';
import LfxButton from '~/components/uikit/button/button.vue';
import LfxIcon from '~/components/uikit/icon/icon.vue';
import LfxSkeleton from '~/components/uikit/skeleton/skeleton.vue';
import type { EcosystemWrapped } from '~~/types/wrapped/wrapped.types';

import LfxWrappedExampleCard from '../components/wrapped-example-card.vue';
import LfxWrappedProjectSearch from '../components/wrapped-project-search.vue';
import LfxWrappedYearGrid from '../components/wrapped-year-grid.vue';
import {
  LINUX_FOUNDATION_COLLECTION_SLUG,
  POPULAR_WRAPPED_FOUNDATIONS,
  POPULAR_WRAPPED_PROJECTS,
  buildWrappedExamples,
  foundationWrappedRoute,
} from '../config/wrapped-examples';
import { WRAPPED_YEAR, wrappedThemes } from '../config/wrapped-themes';

const STEPS = [
  {
    icon: 'magnifying-glass',
    title: 'Find your project',
    text: 'Search by project name. Every project tracked on LFX Insights with contributions this year has a Wrapped.',
  },
  {
    icon: 'play',
    title: 'Watch the year unfold',
    text: 'Contributions, new contributors, the organizations behind the work, and where the project ranks.',
  },
  {
    icon: 'share-nodes',
    title: 'Share it',
    text: 'Save any slide as an image or share the link with your community.',
  },
];

const props = defineProps<{ data?: EcosystemWrapped; loading: boolean }>();

if (import.meta.client) {
  await import('@linuxfoundation/lfx-ui-core');
}

const heroTheme = wrappedThemes.ink;

const examples = computed(() => (props.data ? buildWrappedExamples(props.data) : []));

const ecosystemStats = computed(() => {
  if (!props.data) return [];
  const { totals } = props.data;
  return [
    { label: 'Contributions', value: formatNumberShort(totals.activityCount) },
    { label: 'Contributors', value: formatNumberShort(totals.contributorCount) },
    { label: 'First-time contributors', value: formatNumberShort(totals.newContributorCount) },
    { label: 'Organizations', value: formatNumberShort(totals.organizationCount) },
  ];
});
</script>

<script lang="ts">
export default {
  name: 'LfxWrappedDiscovery',
};
</script>

<style lang="scss">
.wrapped-discovery {
  font-family: 'Inter', sans-serif;

  .wr-display {
    font-weight: 900;
    letter-spacing: -0.045em;
    line-height: 0.92;
  }

  .wr-line {
    font-family: 'Roboto Slab', serif;
    font-weight: 300;
    line-height: 1.35;
  }

  .wr-in {
    animation: wrapped-discovery-rise 0.7s cubic-bezier(0.2, 0.8, 0.2, 1) both;
    animation-delay: calc(var(--d, 0) * 100ms + 100ms);
  }
}

.wrapped-discovery__legal {
  --lfx-footer-bg: transparent;
  --lfx-footer-text: rgb(255 255 255 / 60%);
  --lfx-footer-link-color: rgb(255 255 255 / 85%);
  --lfx-footer-link-hover-color: #fff;
  --lfx-footer-padding: 0;
  --lfx-footer-font-family: 'Inter', sans-serif;
}

.wrapped-discovery__feature {
  transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);

  &:hover,
  &:focus-visible {
    transform: translateY(-4px);
  }
}

@keyframes wrapped-discovery-rise {
  from {
    opacity: 0;
    transform: translateY(24px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .wrapped-discovery *,
  .wrapped-discovery {
    animation: none !important;
    transition: none !important;
  }
}
</style>
