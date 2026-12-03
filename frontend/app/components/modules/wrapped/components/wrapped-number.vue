<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <!-- The hidden final value reserves the full width, so fitting and layout don't shift mid count-up. -->
  <span class="inline-grid tabular-nums">
    <span class="[grid-area:1/1] invisible">{{ prefix }}{{ finalFormatted }}{{ suffix }}</span>
    <span class="[grid-area:1/1]">{{ prefix }}{{ formatted }}{{ suffix }}</span>
  </span>
</template>

<script setup lang="ts">
import { computed } from 'vue';

import { formatNumber, formatNumberShort } from '~/components/shared/utils/formatter';

import { useCountUp } from '../composables/use-count-up';

const props = withDefaults(
  defineProps<{
    value: number;
    short?: boolean;
    prefix?: string;
    suffix?: string;
    delay?: number;
  }>(),
  { short: false, prefix: '', suffix: '', delay: 250 },
);

const current = useCountUp(() => props.value, 1400, props.delay);
const format = (value: number) => (props.short ? formatNumberShort(value) : formatNumber(value));
const formatted = computed(() => format(current.value));
const finalFormatted = computed(() => format(props.value));
</script>

<script lang="ts">
export default {
  name: 'LfxWrappedNumber',
};
</script>
