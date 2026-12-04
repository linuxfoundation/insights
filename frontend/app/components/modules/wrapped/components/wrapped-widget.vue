<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <nuxt-link
    :to="{ name: LfxRoutes.WRAPPED_PROJECT, params: { slug } }"
    class="wrapped-widget group border relative flex flex-col items-center gap-3 overflow-hidden rounded-2xl px-5 py-7 text-center"
    :style="{ background: lfxColors.brand[50], borderColor: lfxColors.brand[100] }"
  >
    <span
      class="wrapped-widget__glow absolute -top-10 -left-8 size-32 rounded-full"
      :style="{ background: lfxColors.discovery[200] }"
    />
    <span
      class="wrapped-widget__glow absolute -bottom-12 -right-6 size-36 rounded-full"
      :style="{ background: lfxColors.positive[200] }"
    />
    <span
      class="wrapped-widget__glow absolute -bottom-14 -left-10 size-28 rounded-full"
      :style="{ background: lfxColors.warning[200] }"
    />

    <span
      class="relative text-2xl font-extrabold leading-tight tracking-tight"
      :style="{ color: lfxColors.brand[900] }"
    >
      2026 Wrapped
    </span>
    <span
      class="relative text-sm leading-snug"
      :style="{ color: lfxColors.neutral[600] }"
    >
      See how {{ name }} did this year.
    </span>
    <span
      class="relative mt-1 rounded-full px-5 py-2 text-sm font-semibold text-white transition-transform group-hover:scale-105"
      :style="{ background: lfxColors.brand[500] }"
    >
      Let's go
    </span>
  </nuxt-link>
</template>

<script setup lang="ts">
import { LfxRoutes } from '~/components/shared/types/routes';
import { lfxColors } from '~/config/styles/colors';

defineProps<{ slug: string; name: string }>();
</script>

<script lang="ts">
export default {
  name: 'LfxWrappedWidget',
};
</script>

<style scoped lang="scss">
.wrapped-widget__glow {
  filter: blur(36px);
  opacity: 0.8;
  pointer-events: none;
}
</style>
