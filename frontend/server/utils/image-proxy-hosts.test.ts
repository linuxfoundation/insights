// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

import { isAllowedImageUrl } from './image-proxy-hosts';

const allowed = (url: string) => isAllowedImageUrl(new URL(url));

describe('isAllowedImageUrl', () => {
  it.each([
    'https://avatars.githubusercontent.com/u/1?v=4',
    'https://github.com/octocat.png',
    'https://media.licdn.com/dms/image/x',
    'https://s.gravatar.com/avatar/abc',
    'https://t1.gstatic.com/faviconV2?url=x',
    'https://lf-master-project-logos-prod.s3.us-east-2.amazonaws.com/a.svg',
    'https://lf-platform-documents-prod.s3.amazonaws.com/a.png',
    'https://s3.us-west-1.amazonaws.com/bucket/a.png',
    'https://avatars-public.downloads.lfx.community/a.png',
    'http://avatars.githubusercontent.com/u/1',
    'https://avatars.githubusercontent.com./u/1',
  ])('allows %s', (url) => {
    expect(allowed(url)).toBe(true);
  });

  it.each([
    ['a host outside the list', 'https://example.com/logo.png'],
    ['our own origin', 'https://insights.linuxfoundation.org/api/image-proxy?url=x'],
    ['a lookalike suffix', 'https://evilgithubusercontent.com/a.png'],
    ['an allowed name under another domain', 'https://avatars.githubusercontent.com.evil.org/a'],
    ['a non-S3 amazonaws host', 'https://ec2-1-2-3-4.compute-1.amazonaws.com/a.png'],
    ['a non-default port', 'https://avatars.githubusercontent.com:8443/u/1'],
    ['https on port 80', 'https://avatars.githubusercontent.com:80/u/1'],
    ['a username', 'https://user@avatars.githubusercontent.com/u/1'],
    ['a password', 'https://user:pass@avatars.githubusercontent.com/u/1'],
    ['another scheme', 'ftp://avatars.githubusercontent.com/u/1'],
    ['an IP literal', 'http://140.82.112.3/a.png'],
  ])('refuses %s', (_name, url) => {
    expect(allowed(url)).toBe(false);
  });
});
