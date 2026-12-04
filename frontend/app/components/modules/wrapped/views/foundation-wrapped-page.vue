<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-ecosystem-wrapped
    v-if="data"
    :data="data"
    @close="navigateTo(collectionPath)"
  />
  <lfx-wrapped-page-state
    v-else
    :loading="!error"
    :message="errorMessage"
    :back-to="discoveryPath"
    back-label="Back to Wrapped"
  />
</template>

<script setup lang="ts">
import { navigateTo } from 'nuxt/app';
import { computed } from 'vue';

import LfxWrappedPageState from '../components/wrapped-page-state.vue';
import { useWrappedPage } from '../composables/use-wrapped-page';
import { WRAPPED_API_SERVICE } from '../services/wrapped.api.service';
import LfxEcosystemWrapped from './ecosystem-wrapped.vue';

const props = defineProps<{ slug: string }>();

const slug = computed(() => props.slug);
const discoveryPath = '/wrapped';
const collectionPath = computed(() => `/collection/details/${props.slug}`);

const { data, error } = WRAPPED_API_SERVICE.fetchFoundationWrapped(slug);

useWrappedPage(() => `${data.value?.collection?.name || 'Foundation'} 2026 Wrapped | LFX Insights`);

const errorMessage = computed(() =>
  (error.value as { statusCode?: number } | null)?.statusCode === 404
    ? 'This foundation has no 2026 contributions yet, so there is nothing to wrap.'
    : 'Wrapped could not load. Refresh the page to try again.',
);
</script>

<script lang="ts">
export default {
  name: 'LfxFoundationWrappedPage',
};
</script>
