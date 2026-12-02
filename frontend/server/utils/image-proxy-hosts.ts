// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// Hosts the avatars and logos in our data come from; each entry also covers its subdomains.
const ALLOWED_DOMAINS = [
  'githubusercontent.com',
  'github.com',
  'gitlab.com',
  'gravatar.com',
  'licdn.com',
  'gstatic.com',
  'googleusercontent.com',
  'downloads.lfx.community',
  'd1ts43dypk8bqh.cloudfront.net',
  'sched.co',
  'slack-edge.com',
  'discordapp.com',
  'twimg.com',
  'credly.com',
  'sessionize.com',
  'graph.facebook.com',
  'fbsbx.com',
  'fbcdn.net',
  'sstatic.net',
  'bsky.app',
  'dev.to',
  'clearbit.com',
];

// Any S3 endpoint, virtual-hosted or path-style, since logos live in many buckets and regions.
const S3_HOST = /(^|\.)s3[.-]([a-z0-9-]+\.)?amazonaws\.com$/;

// The proxy fetches only plain http(s) URLs on default ports from the hosts above.
export function isAllowedImageUrl(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.port !== '' || url.username !== '' || url.password !== '') return false;
  const host = url.hostname.replace(/\.$/, '');
  return S3_HOST.test(host) || ALLOWED_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}
