// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { useHead, useSeoMeta } from 'nuxt/app';

// Display weights are only needed on Wrapped, so they load here instead of globally.
export function useWrappedPage(title: string) {
  useHead({
    link: [
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Inter:wght@800;900&display=swap',
      },
    ],
  });
  useSeoMeta({ title });
  // The chat launcher sits on top of the story, so it is hidden while a Wrapped page is open.
  useHead({
    style: [
      {
        textContent:
          '.intercom-lightweight-app, .intercom-launcher, #intercom-container { display: none !important; }',
      },
    ],
  });
}
