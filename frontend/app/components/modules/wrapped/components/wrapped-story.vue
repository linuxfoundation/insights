<!--
Copyright (c) 2025 The Linux Foundation and each contributor.
SPDX-License-Identifier: MIT
-->
<template>
  <div class="fixed inset-0 z-40 flex items-center justify-center gap-6 bg-brand-900">
    <lfx-icon-button
      class="!hidden md:!flex !text-white"
      icon="chevron-left"
      type="transparent"
      size="large"
      title="Previous slide"
      :disabled="index === 0"
      @click="go(index - 1)"
    />

    <div
      ref="frameRef"
      class="wrapped-story relative w-full h-full md:h-[min(calc(100dvh-3rem),860px)] md:w-auto md:aspect-[9/16] md:rounded-3xl overflow-hidden select-none touch-pan-y outline-none [container-type:inline-size]"
      :class="{ 'wrapped-story--capturing': isExporting }"
      :style="themeStyle"
      tabindex="0"
      role="region"
      aria-roledescription="story"
      :aria-label="props.title"
      @pointerdown="onPointerDown"
      @pointerup="onPointerUp"
      @pointercancel="holding = false"
    >
      <div
        ref="slideRef"
        class="wrapped-story__canvas absolute inset-0"
        :style="themeStyle"
      >
        <transition
          name="wrapped-slide"
          mode="out-in"
          @enter="refit()"
        >
          <div
            :key="currentSlide?.key"
            class="absolute inset-0 flex flex-col px-7 pt-20 pb-14"
            :data-slide="currentSlide?.key"
          >
            <slot
              v-if="currentSlide"
              :slide="currentSlide"
              :index="index"
              :restart="() => go(0)"
              :share="share"
              :download-pdf="downloadPdf"
            />
          </div>
        </transition>
        <p class="absolute bottom-5 left-7 flex items-center gap-1.5 text-xs font-semibold opacity-60">
          <svg
            class="size-3.5 shrink-0"
            viewBox="0 0 40 40"
            fill="currentColor"
            aria-hidden="true"
          >
            <path d="M7.93 32V16.05H0v23.88h23.88V32H7.93Z" />
            <path d="M39.74.09H0v11.99h7.93V8.12h23.88V32h-3.96v7.93h11.89V.09Z" />
          </svg>
          LFX Insights {{ props.year }} Wrapped
        </p>
      </div>

      <div class="absolute top-0 inset-x-0 px-4 pt-4 flex flex-col gap-3 z-10">
        <div class="flex gap-1">
          <div
            v-for="(slide, slideIndex) in props.slides"
            :key="slide.key"
            class="h-[3px] flex-1 rounded-full overflow-hidden"
            :style="{ background: 'color-mix(in srgb, var(--wr-ink) 25%, transparent)' }"
          >
            <div
              class="h-full rounded-full"
              :style="{
                background: 'var(--wr-ink)',
                width: `${slideIndex < index ? 100 : slideIndex === index ? progress * 100 : 0}%`,
              }"
            />
          </div>
        </div>
        <div class="flex items-center justify-end gap-1 wrapped-story__controls">
          <span
            v-if="isExporting"
            class="text-xs font-semibold mr-1"
          >
            Preparing PDF {{ exportProgress }}/{{ props.slides.length }}
          </span>
          <lfx-icon-button
            :icon="isPaused ? 'play' : 'pause'"
            type="transparent"
            size="small"
            :title="isPaused ? 'Play' : 'Pause'"
            @click="manualPause = !manualPause"
          />
          <lfx-icon-button
            icon="arrow-down-to-line"
            type="transparent"
            size="small"
            title="Save slide as image"
            :disabled="isSaving"
            @click="saveImage()"
          />
          <lfx-icon-button
            icon="file-pdf"
            type="transparent"
            size="small"
            title="Download all slides as PDF"
            :disabled="isSaving"
            @click="downloadPdf()"
          />
          <lfx-icon-button
            icon="xmark"
            type="transparent"
            size="small"
            title="Close"
            @click="emit('close')"
          />
        </div>
      </div>

      <p
        class="sr-only"
        aria-live="polite"
      >
        Slide {{ index + 1 }} of {{ props.slides.length }}
      </p>
    </div>

    <lfx-icon-button
      class="!hidden md:!flex !text-white"
      icon="chevron-right"
      type="transparent"
      size="large"
      title="Next slide"
      :disabled="index === props.slides.length - 1"
      @click="go(index + 1)"
    />
    <!-- Wrapped pages skip the default layout, which is where the share modal normally mounts. -->
    <lfx-share-global />
    <lfx-toast theme="dark" />
  </div>
</template>

<script setup lang="ts">
import {
  useDocumentVisibility,
  useEventListener,
  usePreferredReducedMotion,
  useRafFn,
  useResizeObserver,
} from '@vueuse/core';
import html2canvas from 'html2canvas';
import { storeToRefs } from 'pinia';
import { computed, nextTick, onMounted, provide, ref, watch } from 'vue';

import LfxShareGlobal from '~/components/shared/modules/share/components/share-global.vue';
import { useShareStore } from '~/components/shared/modules/share/store/share.store';
import { toImageProxySrc } from '~/components/shared/utils/url';
import LfxIconButton from '~/components/uikit/icon-button/icon-button.vue';
import useToastService from '~/components/uikit/toast/toast.service';
import LfxToast from '~/components/uikit/toast/toast.vue';
import { ToastTypesEnum } from '~/components/uikit/toast/types/toast.types';

import { WRAPPED_STATIC_KEY } from '../composables/use-count-up';
import { type WrappedSlideConfig, wrappedThemes } from '../config/wrapped-themes';

const SLIDE_DURATION_MS = 7000;
const TAP_MAX_MS = 250;
const SWIPE_MIN_PX = 50;

const props = defineProps<{
  slides: WrappedSlideConfig[];
  title: string;
  year: number;
  fileName: string;
}>();

const emit = defineEmits<{ (e: 'close'): void }>();

const { showToast } = useToastService();
const shareStore = useShareStore();
const { isShareModalOpen } = storeToRefs(shareStore);
const motion = usePreferredReducedMotion();
const visibility = useDocumentVisibility();

const frameRef = ref<HTMLElement | null>(null);
const slideRef = ref<HTMLElement | null>(null);
const index = ref(0);
const elapsed = ref(0);
const holding = ref(false);
const manualPause = ref(false);
const isSaving = ref(false);
const isExporting = ref(false);
const exportProgress = ref(0);

provide(WRAPPED_STATIC_KEY, isExporting);

const currentSlide = computed(() => props.slides[index.value]);
const isLast = computed(() => index.value >= props.slides.length - 1);
const isPaused = computed(
  () =>
    manualPause.value ||
    isShareModalOpen.value ||
    motion.value === 'reduce' ||
    holding.value ||
    visibility.value === 'hidden',
);
const progress = computed(() => (isLast.value && !isPaused.value ? 1 : Math.min(1, elapsed.value / SLIDE_DURATION_MS)));

const themeStyle = computed(() => {
  const theme = wrappedThemes[currentSlide.value?.theme ?? 'ink'];
  return {
    '--wr-bg': theme.background,
    '--wr-ink': theme.ink,
    '--wr-accent': theme.accent,
    background: 'var(--wr-bg)',
    color: 'var(--wr-ink)',
  };
});

const go = (next: number) => {
  const target = Math.max(0, Math.min(props.slides.length - 1, next));
  if (isSaving.value || target === index.value) return;
  index.value = target;
  elapsed.value = 0;
};

useRafFn(({ delta }) => {
  if (isPaused.value || isLast.value || isSaving.value) return;
  elapsed.value += delta;
  if (elapsed.value >= SLIDE_DURATION_MS) go(index.value + 1);
});

let pointerStart = { x: 0, time: 0 };

const isControl = (event: PointerEvent) =>
  (event.target as HTMLElement | null)?.closest('button, a, .wrapped-story__controls') !== null;

const onPointerDown = (event: PointerEvent) => {
  if (isControl(event)) return;
  pointerStart = { x: event.clientX, time: performance.now() };
  // Capture so a release outside the card still ends the hold.
  frameRef.value?.setPointerCapture(event.pointerId);
  holding.value = true;
};

const onPointerUp = (event: PointerEvent) => {
  if (!holding.value) return;
  holding.value = false;
  const dx = event.clientX - pointerStart.x;
  if (Math.abs(dx) >= SWIPE_MIN_PX) {
    go(index.value + (dx < 0 ? 1 : -1));
    return;
  }
  if (performance.now() - pointerStart.time > TAP_MAX_MS) return;
  const rect = frameRef.value?.getBoundingClientRect();
  const isLeftThird = rect ? event.clientX - rect.left < rect.width / 3 : false;
  go(index.value + (isLeftThird ? -1 : 1));
};

useEventListener('keydown', (event: KeyboardEvent) => {
  if (isShareModalOpen.value) return;
  if (event.key === 'ArrowRight') go(index.value + 1);
  else if (event.key === 'ArrowLeft') go(index.value - 1);
  else if (event.key === 'Escape') emit('close');
  else if (event.key === ' ') {
    event.preventDefault();
    manualPause.value = !manualPause.value;
  } else return;
});

const share = () => {
  shareStore.openShareModal({
    url: `${window.location.origin}${window.location.pathname}`,
    title: props.title,
    area: props.title,
  });
};

const waitForImages = (root: HTMLElement) =>
  Promise.all(
    Array.from(root.querySelectorAll('img'))
      .filter((image) => !image.complete)
      .map(
        (image) =>
          new Promise((resolve) => {
            image.addEventListener('load', resolve, { once: true });
            image.addEventListener('error', resolve, { once: true });
          }),
      ),
  );

// Logo hosts send no CORS headers, so remote images switch to the same-origin proxy before a capture.
const proxyRemoteImages = (root: HTMLElement) => {
  root.querySelectorAll('img').forEach((image) => {
    const src = image.getAttribute('src');
    if (src && /^https?:/.test(src) && new URL(src).origin !== window.location.origin) {
      image.src = toImageProxySrc(src);
    }
  });
  return waitForImages(root);
};

const saveImage = async () => {
  if (!slideRef.value || isSaving.value) return;
  isSaving.value = true;
  try {
    await document.fonts.ready;
    await nextTick();
    await proxyRemoteImages(slideRef.value);
    const canvas = await html2canvas(slideRef.value, {
      useCORS: true,
      allowTaint: false,
      imageTimeout: 5000,
      backgroundColor: null,
      scale: 2,
      onclone: (_doc, element) => element.classList.add('wrapped-story--capturing'),
    });
    const link = document.createElement('a');
    link.download = `${props.fileName}-${currentSlide.value?.key ?? 'slide'}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  } catch (error) {
    console.error('Failed to save Wrapped slide', error);
    showToast('Could not save the image. Try again.', ToastTypesEnum.negative);
  } finally {
    isSaving.value = false;
  }
};

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

// The out-in transition swaps slides over a few frames, so wait until only the settled target slide is left.
const waitForSlide = async (key: string) => {
  for (let frame = 0; frame < 120; frame += 1) {
    const slides = slideRef.value?.querySelectorAll<HTMLElement>('[data-slide]') ?? [];
    const slide = slides[0];
    const settled = slide && !Array.from(slide.classList).some((name) => name.startsWith('wrapped-slide-'));
    if (slides.length === 1 && slide?.dataset.slide === key && settled) return;
    await nextFrame();
  }
};

// Renders every slide in its final state and saves them as one PDF, a page per slide.
const downloadPdf = async () => {
  if (!slideRef.value || isSaving.value) return;
  isSaving.value = true;
  isExporting.value = true;
  const startIndex = index.value;
  try {
    const { jsPDF } = await import('jspdf');
    const { width, height } = slideRef.value.getBoundingClientRect();
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: [width, height] });
    // Unmount the current slide first, so its numbers remount at their final value.
    index.value = -1;
    await nextTick();
    for (let slideIndex = 0; slideIndex < props.slides.length; slideIndex += 1) {
      exportProgress.value = slideIndex + 1;
      index.value = slideIndex;
      await waitForSlide(props.slides[slideIndex]!.key);
      await refit();
      await proxyRemoteImages(slideRef.value);
      const canvas = await html2canvas(slideRef.value, {
        useCORS: true,
        allowTaint: false,
        imageTimeout: 5000,
        backgroundColor: null,
        scale: 2,
        onclone: (_doc, element) => element.classList.add('wrapped-story--capturing'),
      });
      if (slideIndex > 0) pdf.addPage([width, height], 'portrait');
      pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, width, height);
    }
    pdf.save(`${props.fileName}.pdf`);
  } catch (error) {
    console.error('Failed to save Wrapped PDF', error);
    showToast('Could not create the PDF. Try again.', ToastTypesEnum.negative);
  } finally {
    index.value = startIndex;
    elapsed.value = 0;
    isExporting.value = false;
    isSaving.value = false;
  }
};

const MIN_DISPLAY_PX = 18;

// Shrinks display text that overflows the card, e.g. long project names or 9-digit totals.
const fitDisplayText = () => {
  slideRef.value?.querySelectorAll<HTMLElement>('.wr-display').forEach((element) => {
    element.style.fontSize = '';
    if (element.scrollWidth <= element.clientWidth) return;
    let size = Math.floor(parseFloat(getComputedStyle(element).fontSize) * (element.clientWidth / element.scrollWidth));
    element.style.fontSize = `${size}px`;
    while (element.scrollWidth > element.clientWidth && size > MIN_DISPLAY_PX) {
      size -= 2;
      element.style.fontSize = `${size}px`;
    }
  });
};

const refit = () => document.fonts.ready.then(() => nextTick(fitDisplayText));

useResizeObserver(frameRef, refit);

watch(
  () => props.slides.length,
  () => go(Math.min(index.value, props.slides.length - 1)),
);

onMounted(() => frameRef.value?.focus());
</script>

<script lang="ts">
export default {
  name: 'LfxWrappedStory',
};
</script>

<style lang="scss">
.wrapped-story {
  font-family: 'Inter', sans-serif;

  .wrapped-story__canvas {
    transition:
      background-color 0.6s ease,
      color 0.6s ease;
  }

  .wrapped-story__controls .c-icon-button,
  .wrapped-story__controls button {
    color: var(--wr-ink);
  }

  .wr-display {
    overflow-wrap: normal;
    font-weight: 900;
    letter-spacing: -0.045em;
    line-height: 0.88;
  }

  .wr-line {
    font-family: 'Roboto Slab', serif;
    font-weight: 300;
    line-height: 1.35;
  }

  .wr-in {
    animation: wrapped-rise 0.7s cubic-bezier(0.2, 0.8, 0.2, 1) both;
    animation-delay: calc(var(--d, 0) * 140ms + 150ms);
  }
}

.wrapped-story--capturing *,
.wrapped-story--capturing {
  animation: none !important;
  transition: none !important;
}

// html2canvas draws digits one by one, so tabular widths leave gaps around a "1".
.wrapped-story--capturing .tabular-nums {
  font-variant-numeric: normal;
}

.wrapped-slide-enter-active,
.wrapped-slide-leave-active {
  transition: opacity 0.25s ease;
}

.wrapped-slide-enter-from,
.wrapped-slide-leave-to {
  opacity: 0;
}

@keyframes wrapped-rise {
  from {
    opacity: 0;
    transform: translateY(24px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .wrapped-story *,
  .wrapped-story {
    animation: none !important;
    transition: none !important;
  }
}
</style>
