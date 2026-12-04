<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <lfx-foundation-wrapped-page :slug="LINUX_FOUNDATION_COLLECTION_SLUG" />
</template>

<script setup lang="ts">
import { LINUX_FOUNDATION_COLLECTION_SLUG } from '~/components/modules/wrapped/config/wrapped-examples';
import LfxFoundationWrappedPage from '~/components/modules/wrapped/views/foundation-wrapped-page.vue';

definePageMeta({ layout: false });
</script>
