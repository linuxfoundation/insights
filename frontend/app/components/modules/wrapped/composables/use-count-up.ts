// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { usePreferredReducedMotion } from '@vueuse/core';
import { type InjectionKey, type Ref, inject, onBeforeUnmount, onMounted, ref } from 'vue';

// True while the story renders slides for a PDF, so numbers show their final value at once.
export const WRAPPED_STATIC_KEY: InjectionKey<Ref<boolean>> = Symbol('wrapped-static');

export function useCountUp(target: () => number, duration = 1400, delay = 250) {
  const value = ref(0);
  const motion = usePreferredReducedMotion();
  const isStatic = inject(WRAPPED_STATIC_KEY, ref(false));
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  onMounted(() => {
    const end = target();
    if (motion.value === 'reduce' || isStatic.value || end === 0) {
      value.value = end;
      return;
    }
    timer = setTimeout(() => {
      const start = performance.now();
      const tick = (now: number) => {
        const progress = Math.min(1, (now - start) / duration);
        value.value = Math.round(end * (1 - (1 - progress) ** 4));
        if (progress < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }, delay);
  });

  onBeforeUnmount(() => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  });

  return value;
}
