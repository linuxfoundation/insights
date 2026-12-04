// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

export interface BannerConfig {
  text: string;
  // Shown instead of `text` on small screens, where the bar has room for one short line.
  shortText?: string;
  linkText: string;
  // A path starting with "/" navigates in the app; any other link opens in a new tab.
  link: string;
  variant: 'brand' | 'wrapped';
  validUntil: Date;
  key: string;
  enabled: boolean;
}

export const bannerConfig: BannerConfig = {
  text: "2026 Wrapped is here. See your project's year in open source.",
  shortText: '2026 Wrapped is here',
  linkText: "Let's go",
  link: '/wrapped',
  variant: 'wrapped',
  validUntil: new Date('2027-02-01'),
  key: 'lfx-wrapped-2026-banner',
  enabled: true,
};
