// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { usePreferredReducedMotion } from '@vueuse/core';
import { onBeforeUnmount, onMounted, ref } from 'vue';

export function useCountUp(target: () => number, duration = 1400, delay = 250) {
  const value = ref(0);
  const motion = usePreferredReducedMotion();
  let frame = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  onMounted(() => {
    const end = target();
    if (motion.value === 'reduce' || end === 0) {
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
