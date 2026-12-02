// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Nitro picks the SSR renderer's cache from the `**` rule alone, so page `cache: false` rules apply here.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:response', (response, { event }) => {
    if (getRouteRules(event).cache === false) {
      response.headers['cache-control'] = 'no-store';
    }
  });
});
