// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// Hosts the avatars and logos in our data come from; a leading dot also allows subdomains.
const ALLOWED_HOSTS = new Set([
  'avatars.githubusercontent.com',
  'avatars0.githubusercontent.com',
  'avatars1.githubusercontent.com',
  'avatars2.githubusercontent.com',
  'avatars3.githubusercontent.com',
  'github.com',
  'gitlab.com',
  'lh3.googleusercontent.com',
  'lh4.googleusercontent.com',
  'lh5.googleusercontent.com',
  'lh6.googleusercontent.com',
  'cdn.discordapp.com',
  'avatars.sched.co',
  'avatars.slack-edge.com',
  'a.slack-edge.com',
  'images.credly.com',
  'cdn.sessionize.com',
  'graph.facebook.com',
  'platform-lookaside.fbsbx.com',
  'i.sstatic.net',
  'cdn.bsky.app',
  'media2.dev.to',
  'logo.clearbit.com',
  'd1ts43dypk8bqh.cloudfront.net',
]);
const ALLOWED_SUFFIXES = [
  '.gravatar.com',
  '.licdn.com',
  '.gstatic.com',
  '.twimg.com',
  '.fbcdn.net',
  '.downloads.lfx.community',
];

const S3_BUCKETS = new Set([
  'lf-master-organization-logos-prod',
  'lf-master-project-logos-prod',
  'lf-platform-documents-prod',
  'lfx-cdn-prod',
  'platform-logos-myprofile-api-prod',
  'crustdata-media',
  'progai-linkedin-avatars',
]);
// Virtual-hosted (bucket.s3.region.amazonaws.com) and path-style (s3.region.amazonaws.com/bucket).
const S3_HOST = /^(?:([a-z0-9.-]+)\.)?s3[.-](?:[a-z0-9-]+\.)?amazonaws\.com$/;

function isAllowedS3(host: string, path: string): boolean {
  const match = S3_HOST.exec(host);
  if (!match) return false;
  const bucket = match[1] ?? path.split('/')[1] ?? '';
  return S3_BUCKETS.has(bucket);
}

// The proxy fetches only plain http(s) URLs on default ports from the hosts above.
export function isAllowedImageUrl(url: URL): boolean {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
  if (url.port !== '' || url.username !== '' || url.password !== '') return false;
  const host = url.hostname.replace(/\.$/, '');
  return (
    ALLOWED_HOSTS.has(host) ||
    ALLOWED_SUFFIXES.some((suffix) => host.endsWith(suffix)) ||
    isAllowedS3(host, url.pathname)
  );
}
