<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-wrapped-discovery
    :data="data"
    :foundations="foundations"
    :loading="isPending"
  />
</template>

<script setup lang="ts">
import { onServerPrefetch } from 'vue';

import { useWrappedPage } from '~/components/modules/wrapped/composables/use-wrapped-page';
import { WRAPPED_YEAR } from '~/components/modules/wrapped/config/wrapped-themes';
import { WRAPPED_API_SERVICE } from '~/components/modules/wrapped/services/wrapped.api.service';
import LfxWrappedDiscovery from '~/components/modules/wrapped/views/wrapped-discovery.vue';

definePageMeta({ layout: false });

const description = `Search any open source project on LFX Insights and see its ${WRAPPED_YEAR} story: contributions, new contributors, top organizations and rankings.`;

useWrappedPage(`${WRAPPED_YEAR} Wrapped: your project's year in open source | LFX Insights`, description);

const { data, isPending, suspense } = WRAPPED_API_SERVICE.fetchEcosystemWrapped();
const { data: foundations, suspense: foundationsSuspense } = WRAPPED_API_SERVICE.fetchWrappedFoundations();
const { suspense: excludedProjectsSuspense } = WRAPPED_API_SERVICE.fetchWrappedExcludedProjects();

// Rendering the totals and examples on the server keeps them in the HTML that crawlers and link previews read.
onServerPrefetch(() => suspense().catch(() => undefined));
onServerPrefetch(() => foundationsSuspense().catch(() => undefined));
onServerPrefetch(() => excludedProjectsSuspense().catch(() => undefined));
</script>
