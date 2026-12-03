<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div
    class="wrapped-year-grid"
    :class="{ 'wrapped-year-grid--small': props.small }"
    aria-hidden="true"
  >
    <span
      v-for="cell in cells"
      :key="cell.index"
      class="wrapped-year-grid__cell"
      :style="{ '--o': cell.opacity, '--d': cell.week }"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import type { WrappedMonth } from '~~/types/wrapped/wrapped.types';

const WEEKS_IN_YEAR = 53;

const props = withDefaults(defineProps<{ monthly: WrappedMonth[]; small?: boolean }>(), {
  small: false,
});

// Weeks inherit their month's share of the busiest month; a light hash varies the days.
// Only weeks up to the last month in the series are drawn, so days still to come are left out.
const cells = computed(() => {
  const peak = Math.max(1, ...props.monthly.map((month) => month.activityCount));
  const byMonth = new Map(props.monthly.map((month) => [month.month, month.activityCount / peak]));
  const lastMonth = Math.max(1, ...props.monthly.map((month) => month.month));
  const weeks = Math.round((lastMonth * WEEKS_IN_YEAR) / 12);
  return Array.from({ length: weeks * 7 }, (_, index) => {
    const week = Math.floor(index / 7);
    const month = Math.min(12, Math.floor((week * 12) / WEEKS_IN_YEAR) + 1);
    const level = byMonth.get(month) ?? 0;
    const jitter = ((index * 7919) % 13) / 13;
    return { index, week, opacity: level === 0 ? 0.08 : 0.15 + level * (0.55 + jitter * 0.3) };
  });
});
</script>

<script lang="ts">
export default {
  name: 'LfxWrappedYearGrid',
};
</script>

<style scoped lang="scss">
.wrapped-year-grid {
  display: grid;
  grid-auto-flow: column;
  grid-template-rows: repeat(7, 1fr);
  grid-auto-columns: 1fr;
  gap: 3px;
  width: 100%;
}

.wrapped-year-grid--small {
  gap: 1.5px;
}

.wrapped-year-grid__cell {
  aspect-ratio: 1;
  border-radius: 2px;
  background: var(--wr-ink);
  opacity: var(--o);
  animation: wrapped-cell-in 0.5s ease-out both;
  animation-delay: calc(var(--d) * 18ms + 300ms);
}

@keyframes wrapped-cell-in {
  from {
    opacity: 0;
    transform: scale(0.2);
  }
}
</style>
