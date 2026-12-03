<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div
    class="flex items-end gap-1.5 h-40 w-full"
    role="img"
    :aria-label="ariaLabel"
  >
    <div
      v-for="bar in bars"
      :key="bar.month"
      class="flex flex-col items-center gap-2 flex-1 h-full justify-end"
    >
      <div
        class="wrapped-month-bars__bar w-full rounded-t-sm"
        :style="{
          height: `${bar.height}%`,
          background: bar.isPeak ? 'var(--wr-accent)' : 'var(--wr-ink)',
          opacity: bar.isPeak ? 1 : 0.35,
          '--d': bar.month,
        }"
      />
      <span class="text-xs font-medium opacity-70">{{ bar.label }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import { formatNumber } from '~/components/shared/utils/formatter';
import type { WrappedMonth } from '~~/types/wrapped/wrapped.types';

import { MONTH_NAMES } from '../config/wrapped-themes';

const props = defineProps<{ monthly: WrappedMonth[]; peakMonth: number }>();

const bars = computed(() => {
  const peak = Math.max(1, ...props.monthly.map((month) => month.activityCount));
  return MONTH_NAMES.map((name, index) => {
    const count = props.monthly.find((month) => month.month === index + 1)?.activityCount ?? 0;
    return {
      month: index + 1,
      label: name.charAt(0),
      height: Math.max(2, (count / peak) * 100),
      isPeak: index + 1 === props.peakMonth,
    };
  });
});

const ariaLabel = computed(() =>
  props.monthly.map((month) => `${MONTH_NAMES[month.month - 1]}: ${formatNumber(month.activityCount)}`).join(', '),
);
</script>

<script lang="ts">
export default {
  name: 'LfxWrappedMonthBars',
};
</script>

<style scoped lang="scss">
.wrapped-month-bars__bar {
  transform-origin: bottom;
  animation: wrapped-bar-in 0.8s cubic-bezier(0.2, 0.8, 0.2, 1) both;
  animation-delay: calc(var(--d) * 60ms + 400ms);
}

@keyframes wrapped-bar-in {
  from {
    transform: scaleY(0);
  }
}
</style>
