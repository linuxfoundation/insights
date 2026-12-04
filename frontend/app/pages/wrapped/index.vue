<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-wrapped-discovery
    :data="data"
    :loading="isPending"
  />
</template>

<script setup lang="ts">
import { useSeoMeta } from 'nuxt/app';
import { onServerPrefetch } from 'vue';

import { useWrappedPage } from '~/components/modules/wrapped/composables/use-wrapped-page';
import { WRAPPED_YEAR } from '~/components/modules/wrapped/config/wrapped-themes';
import { WRAPPED_API_SERVICE } from '~/components/modules/wrapped/services/wrapped.api.service';
import LfxWrappedDiscovery from '~/components/modules/wrapped/views/wrapped-discovery.vue';

definePageMeta({ layout: false });

const description = `See the ${WRAPPED_YEAR} story of any open source project on LFX Insights: contributions, new contributors, top organizations and rankings. Search for your project and share its Wrapped.`;

useWrappedPage(`${WRAPPED_YEAR} Wrapped: your project's year in open source | LFX Insights`);
useSeoMeta({ description, ogDescription: description });

const { data, isPending, suspense } = WRAPPED_API_SERVICE.fetchEcosystemWrapped();

// Rendering the totals and examples on the server keeps them in the HTML that crawlers and link previews read.
onServerPrefetch(() => suspense().catch(() => undefined));
</script>
