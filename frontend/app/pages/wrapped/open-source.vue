<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-ecosystem-wrapped
    v-if="data"
    :data="data"
    @close="navigateTo(discoveryPath)"
  />
  <lfx-wrapped-page-state
    v-else
    :loading="!error"
    message="Wrapped could not load. Refresh the page to try again."
    :back-to="discoveryPath"
    back-label="Back to Wrapped"
  />
</template>

<script setup lang="ts">
import { navigateTo } from 'nuxt/app';

import LfxWrappedPageState from '~/components/modules/wrapped/components/wrapped-page-state.vue';
import { useWrappedPage } from '~/components/modules/wrapped/composables/use-wrapped-page';
import { WRAPPED_API_SERVICE } from '~/components/modules/wrapped/services/wrapped.api.service';
import LfxEcosystemWrapped from '~/components/modules/wrapped/views/ecosystem-wrapped.vue';

definePageMeta({ layout: false });

useWrappedPage('Open source 2026 Wrapped | LFX Insights');
const discoveryPath = '/wrapped';
const { data, error } = WRAPPED_API_SERVICE.fetchEcosystemWrapped();
</script>
