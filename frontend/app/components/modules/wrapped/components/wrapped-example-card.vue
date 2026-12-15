<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <component
    :is="props.example.to ? NuxtLink : 'div'"
    :to="props.example.to ?? undefined"
    :class="{ 'wrapped-example-card--link': props.example.to }"
    class="wrapped-example-card group flex flex-col gap-6 min-h-52 sm:aspect-[4/5] rounded-3xl p-4 sm:p-5 [container-type:inline-size]"
    :style="{ background: theme.background, color: theme.ink }"
  >
    <div class="flex items-start justify-between">
      <lfx-avatar
        v-if="props.example.logoUrl !== null"
        type="project"
        size="large"
        :src="props.example.logoUrl || undefined"
      />
      <lfx-icon
        v-if="props.example.to"
        name="arrow-up-right"
        :size="18"
        class="ml-auto opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
      />
    </div>
    <div class="mt-auto min-w-0">
      <p
        class="text-xs font-semibold uppercase tracking-wider"
        :style="{ color: theme.accent }"
      >
        {{ props.example.label }}
      </p>
      <p class="wr-display text-[clamp(1.125rem,13cqw,2.5rem)] mt-2 break-words">{{ props.example.name }}</p>
      <p
        v-if="props.example.stat"
        class="text-sm mt-3 opacity-80"
      >
        {{ props.example.stat }}
      </p>
    </div>
  </component>
</template>

<script setup lang="ts">
import { computed, resolveComponent } from 'vue';

import LfxAvatar from '~/components/uikit/avatar/avatar.vue';
import LfxIcon from '~/components/uikit/icon/icon.vue';

import type { WrappedExample } from '../config/wrapped-examples';
import { wrappedThemes } from '../config/wrapped-themes';

const props = defineProps<{ example: WrappedExample }>();

const theme = computed(() => wrappedThemes[props.example.theme]);
const NuxtLink = resolveComponent('NuxtLink');
</script>

<script lang="ts">
export default {
  name: 'LfxWrappedExampleCard',
};
</script>

<style scoped lang="scss">
.wrapped-example-card {
  transition: transform 0.25s cubic-bezier(0.2, 0.8, 0.2, 1);

  &--link:hover,
  &--link:focus-visible {
    transform: translateY(-4px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .wrapped-example-card {
    transition: none;
  }
}
</style>
