// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitepress';

// https://vitepress.dev/reference/site-config
export default defineConfig({
  base: '/docs/',
  title: 'LFX Insights Documentation',
  description:
    "Insights evaluates the health and trustworthiness of the world's most critical open source software.",
  head: [
    [
      'link',
      { rel: 'icon', href: 'https://cdn.platform.linuxfoundation.org/assets/lf-favicon.png' },
    ], // Adjust the path if you use a different favicon format
    [
      'script',
      {
        src: 'https://transcend-cdn.com/cm/f484e2d0-ad2e-43a9-9d64-d07f6fa20966/airgap.js',
        'data-cfasync': 'false',
        'data-prompt': 'auto',
      },
    ],
    ['script', { src: 'https://kit.fontawesome.com/d65f54d9ea.js' }],
    [
      'script',
      {
        defer: '',
        'data-domain': 'insights.linuxfoundation.org',
        src: 'https://plausible.io/js/script.js',
      },
    ],
  ],
  vite: {
    resolve: {
      alias: [
        {
          find: /^.*\/VPNav\.vue$/,
          replacement: fileURLToPath(
            new URL('./theme/components/CustomNavbar.vue', import.meta.url),
          ),
        },
      ],
    },
  },
  themeConfig: {
    search: {
      provider: 'local',
      options: {
        translations: {
          button: {
            buttonText: 'Search the docs...',
            buttonAriaLabel: 'Search the docs...',
          },
        },
      },
    },
    // https://vitepress.dev/reference/default-theme-config
    sidebar: [
      {
        text: 'Introduction',
        items: [
          { text: 'What is Insights?', link: '/introduction/what-is-insights/index.md' },
          { text: 'LF Open Source Index', link: '/introduction/lf-oss-index/index.md' },
          { text: 'Data Sources', link: '/introduction/data-sources/index.md' },
          { text: 'Data Quality', link: '/introduction/data-quality/index.md' },
          {
            text: 'Contributor Affiliations',
            link: '/introduction/contributor-affiliations/index.md',
          },
          {
            text: 'Code contributions & Collaborations',
            link: '/introduction/contributions/index.md',
          },
          { text: 'Maintainers', link: '/introduction/maintainers/index.md' },
        ],
      },
      {
        text: 'Metrics',
        items: [
          { text: 'Health Score', link: '/metrics/health-score/index.md' },
          { text: 'Contributors', link: '/metrics/contributors/index.md' },
          { text: 'Popularity', link: '/metrics/popularity/index.md' },
          { text: 'Development', link: '/metrics/development/index.md' },
          { text: 'Security & Best Practices', link: '/metrics/security/index.md' },
        ],
      },
      {
        text: 'Features',
        items: [
          { text: 'LFX Data Copilot', link: '/features/lfx-data-copilot/index.md' },
          {
            text: 'AI Documentation Readiness',
            link: '/features/ai-documentation-readiness/index.md',
          },
          { text: 'Repository Groups', link: '/features/repository-groups/index.md' },
          { text: 'Community Collections', link: '/features/community-collections/index.md' },
          { text: 'Company Page', link: '/features/organization-page/index.md' },
          { text: '2026 Wrapped', link: '/features/wrapped/index.md' },
        ],
      },
      {
        text: 'More',
        items: [
          { text: 'FAQ', link: '/more/faq/index.md' },
          { text: 'Glossary', link: '/more/glossary/index.md' },
        ],
      },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/linuxfoundation/insights' }],
  },
});
