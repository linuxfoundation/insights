<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div class="fixed inset-0 flex flex-col items-center justify-center gap-6 bg-brand-900 text-white px-6 text-center">
    <lfx-spinner
      v-if="props.loading"
      :size="40"
    />
    <template v-else>
      <p class="text-xl font-semibold max-w-md">{{ props.message }}</p>
      <nuxt-link :to="props.backTo">
        <lfx-button
          type="tertiary"
          button-style="pill"
        >
          {{ props.backLabel }}
        </lfx-button>
      </nuxt-link>
    </template>
  </div>
</template>

<script setup lang="ts">
import LfxButton from '~/components/uikit/button/button.vue';
import LfxSpinner from '~/components/uikit/spinner/spinner.vue';

const props = defineProps<{
  loading: boolean;
  message?: string;
  backTo: string;
  backLabel: string;
}>();
</script>

<script lang="ts">
export default {
  name: 'LfxWrappedPageState',
};
</script>
