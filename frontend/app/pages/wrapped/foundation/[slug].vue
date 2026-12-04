<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-foundation-wrapped-page :slug="slug" />
</template>

<script setup lang="ts">
import { useRoute } from 'nuxt/app';
import { computed } from 'vue';

import LfxFoundationWrappedPage from '~/components/modules/wrapped/views/foundation-wrapped-page.vue';

definePageMeta({ layout: false });

const route = useRoute();
const slug = computed(() => route.params.slug as string);
</script>
