// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { useHead, useSeoMeta } from 'nuxt/app';

const SOCIAL_IMAGE = '/images/og-image/wrapped.png';
const DEFAULT_DESCRIPTION =
  "A project's year in open source on LFX Insights: contributions, new contributors, top organizations and rankings.";

// Display weights are only needed on Wrapped, so they load here instead of globally.
export function useWrappedPage(
  title: string | (() => string),
  description: string = DEFAULT_DESCRIPTION,
) {
  useHead({
    link: [
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Inter:wght@800;900&display=swap',
      },
    ],
  });
  // Link previews otherwise fall back to the site-wide title and image from setup/head.ts.
  useSeoMeta({
    title,
    description,
    ogTitle: title,
    ogDescription: description,
    ogImage: SOCIAL_IMAGE,
    ogImageWidth: 1200,
    ogImageHeight: 630,
    ogImageAlt: "LFX Insights Wrapped: your project's year in open source",
    twitterTitle: title,
    twitterDescription: description,
    twitterImage: SOCIAL_IMAGE,
  });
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
