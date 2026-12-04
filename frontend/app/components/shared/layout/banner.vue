<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div
    v-if="isBannerVisible"
    class="c-banner py-2 pl-5 pr-9 flex items-center justify-center gap-3 relative"
    :class="`c-banner--${bannerConfig.variant}`"
  >
    <span class="sm:!text-xs text-2xs sm:leading-4 leading-3.5 font-medium">
      <span :class="bannerConfig.shortText ? 'hidden sm:inline' : ''">{{ bannerConfig.text }}</span>
      <span
        v-if="bannerConfig.shortText"
        class="sm:hidden"
        >{{ bannerConfig.shortText }}</span
      >
    </span>
    <nuxt-link
      v-if="isInternalLink"
      :to="bannerConfig.link"
      :class="linkClass"
      >{{ bannerConfig.linkText }}</nuxt-link
    >
    <a
      v-else
      :href="bannerConfig.link"
      :class="linkClass"
      target="_blank"
      rel="noopener noreferrer"
      >{{ bannerConfig.linkText }}</a
    >

    <button
      type="button"
      class="absolute top-1/2 -translate-y-1/2 right-2"
      aria-label="Close banner"
      @click="flagBanner"
    >
      <lfx-icon
        :size="14"
        name="close"
      />
    </button>
  </div>
</template>

<script setup lang="ts">
import { storeToRefs } from 'pinia';
import { onMounted } from 'vue';

import { useBannerStore } from '~/components/shared/store/banner.store';
import LfxIcon from '~/components/uikit/icon/icon.vue';
import { bannerConfig } from '~/config/banner.config';

const bannerStore = useBannerStore();
const { isBannerVisible } = storeToRefs(bannerStore);
const { hideBanner, checkBannerVisibility } = bannerStore;

const isInternalLink = bannerConfig.link.startsWith('/');
const linkClass =
  'c-banner__link font-bold no-underline whitespace-nowrap sm:!text-xs text-2xs sm:leading-4 leading-3.5';

const flagBanner = () => {
  hideBanner();
};

onMounted(() => {
  isBannerVisible.value = checkBannerVisibility();
});
</script>

<script lang="ts">
export default {
  name: 'LfxBanner',
};
</script>

<style scoped lang="scss">
.c-banner--brand {
  @apply bg-brand-800 text-white;

  .c-banner__link:hover {
    @apply underline;
  }
}

// Pastel glows in the Wrapped colors over a pale brand tint.
.c-banner--wrapped {
  @apply text-neutral-900 border-b border-brand-100;

  background:
    radial-gradient(ellipse 30% 180% at 5% 0%, theme('colors.discovery.200 / 90%'), transparent 70%),
    radial-gradient(ellipse 22% 160% at 22% 120%, theme('colors.warning.200 / 80%'), transparent 70%),
    radial-gradient(ellipse 32% 200% at 90% 100%, theme('colors.positive.200 / 90%'), transparent 70%),
    theme('colors.brand.50');

  // Negative margin lets the pill sit inside the bar without making it taller.
  .c-banner__link {
    @apply -my-1 rounded-full bg-brand-500 text-white px-3 py-1 transition-colors;

    &:hover {
      @apply bg-brand-600;
    }
  }
}
</style>
