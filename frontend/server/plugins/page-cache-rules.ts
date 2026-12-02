// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// The SSR renderer only gets the `**` cache rule, so page cache: false rules are applied here.
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:response', (response, { event }) => {
    // no-store also makes Nitro drop the stale 200 once a page starts answering 404.
    const failed = (response.statusCode ?? 200) >= 400;
    if (response.headers && (failed || getRouteRules(event).cache === false)) {
      response.headers['cache-control'] = 'no-store';
    }
  });
});
