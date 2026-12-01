// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

export default {
  sitemap: {
    // The module's own cache is per-pod memory that collection visibility changes can't clear.
    cacheMaxAgeSeconds: 0,
    sitemaps: {
      static: {
        sources: ['/api/seo/sitemap/static'],
      },
      collections: {
        sources: ['/api/seo/sitemap/collections'],
      },
      projects: {
        sources: ['/api/seo/sitemap/projects'],
      },
      leaderboards: {
        sources: ['/api/seo/sitemap/leaderboards'],
      },
      ossIndexGroups: {
        sources: ['/api/seo/sitemap/oss-index-groups'],
      },
      ossIndexCategories: {
        sources: ['/api/seo/sitemap/oss-index-categories'],
      },
      docs: {
        sources: ['/api/seo/sitemap/docs'],
      },
      blog: {
        sources: ['/api/seo/sitemap/blog'],
      },
    },
  },
};
