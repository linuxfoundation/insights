<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->

<template>
  <div class="flex justify-center items-center gap-6 py-8">
    <div
      class="cursor-pointer"
      @click="twitter()"
    >
      <NuxtImg
        src="/images/share/x.svg"
        alt="X/Twitter"
        loading="lazy"
        width="40"
        height="40"
      />
    </div>

    <div
      class="cursor-pointer"
      @click="linkedin()"
    >
      <NuxtImg
        src="/images/share/linkedin.svg"
        alt="LinkedIn"
        loading="lazy"
        width="40"
        height="40"
      />
    </div>
    <div
      class="cursor-pointer"
      @click="reddit()"
    >
      <NuxtImg
        src="/images/share/reddit.svg"
        alt="Reddit"
        loading="lazy"
        width="40"
        height="40"
      />
    </div>
    <lfx-tooltip
      content="Send email"
      @click="email()"
    >
      <lfx-icon-button
        icon="envelope"
        size="large"
      />
    </lfx-tooltip>
  </div>

  <div class="flex items-center">
    <div class="border-t border-neutral-200 flex-grow" />
    <p class="text-body-2 uppercase text-neutral-500 px-4">or</p>
    <div class="border-t border-neutral-200 flex-grow" />
  </div>

  <div class="flex items-center pt-8 gap-3">
    <!-- <lfx-input
      :model-value="defaults.url || ''"
      disabled
      class="!rounded-full flex-grow"
    /> -->
    <lfx-button
      type="tertiary"
      class="!rounded-full w-full flex justify-center"
      @click="copy(defaults.url)"
    >
      <lfx-icon name="clone" />
      Copy link
    </lfx-button>
  </div>
</template>

<script setup lang="ts">
// import LfxInput from "~/components/uikit/input/input.vue";
import type { ShareData } from '~/components/shared/modules/share/types/share.types';
import LfxButton from '~/components/uikit/button/button.vue';
import LfxIconButton from '~/components/uikit/icon-button/icon-button.vue';
import LfxIcon from '~/components/uikit/icon/icon.vue';
import useToastService from '~/components/uikit/toast/toast.service';
import { ToastTypesEnum } from '~/components/uikit/toast/types/toast.types';
import LfxTooltip from '~/components/uikit/tooltip/tooltip.vue';

const props = defineProps<{
  defaults: ShareData;
}>();

const { showToast } = useToastService();

const emit = defineEmits<{ (e: 'copied'): void }>();

const copy = async (url: string) => {
  try {
    await navigator.clipboard.writeText(url);
    showToast(`Link copied to clipboard`, ToastTypesEnum.positive);
    props.defaults.onShare?.('copy');
    emit('copied');
  } catch {
    showToast(`Failed to copy link`, ToastTypesEnum.negative);
  }
};

const email = () => {
  const title = props.defaults?.title ? `Check this out: ${props.defaults.title}` : 'Check this out';
  const url = encodeURIComponent(props.defaults.url);
  const link = `mailto:?subject=${encodeURIComponent(title)}&body=${url}`;
  props.defaults.onShare?.('email');
  window?.open(link, '_blank');
};

const twitter = () => {
  const { url } = props.defaults;
  const title = props.defaults?.title ? `Explore ${props.defaults.title}` : 'Explore this';

  const link = `https://twitter.com/intent/tweet?text=${encodeURIComponent(`${title} ${url}`)}`;
  const width = 640;
  const height = 480;
  const left = window.screen.width / 2 - width / 2;
  const top = window.screen.height / 2 - height / 2;
  props.defaults.onShare?.('twitter');
  window?.open(
    link,
    '_blank',
    `width=${width},height=${height},top=${top},left=${left},menubar=no,location=no,status=no`,
  );
};

const reddit = () => {
  const url = encodeURIComponent(props.defaults.url);
  const title = props.defaults?.title ? `Explore ${props.defaults.title}` : 'Explore this';
  const link = `https://www.reddit.com/submit?title=${encodeURIComponent(title)}&url=${url}`;
  props.defaults.onShare?.('reddit');
  window?.open(link, '_blank');
};

const linkedin = () => {
  const url = encodeURIComponent(props.defaults.url);

  const link = `https://www.linkedin.com/sharing/share-offsite/?url=${url}`;
  const width = 640;
  const height = 480;
  const left = window.screen.width / 2 - width / 2;
  const top = window.screen.height / 2 - height / 2;
  props.defaults.onShare?.('linkedin');
  window?.open(
    link,
    '_blank',
    `width=${width},height=${height},top=${top},left=${left},menubar=no,location=no,status=no`,
  );
};
</script>

<script lang="ts">
export default {
  name: 'LfxShareActions',
};
</script>
