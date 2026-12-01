// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

import { isGithubRepoUrl } from './security-repo';

describe('isGithubRepoUrl', () => {
  it('accepts a github.com owner/repo URL', () => {
    expect(isGithubRepoUrl('https://github.com/onap/so')).toBe(true);
  });

  it.each([
    'https://gerrit.onap.org/r/so',
    'https://gitlab.com/sylva-projects/sylva-core',
    'https://gitlab.com/sylva-projects/sylva-elements/terraform',
    'https://github.com.evil.example/onap/so',
    'https://evil.example/github.com/onap/so',
    'http://github.com/onap/so',
    'https://github.com:8443/onap/so',
    'https://user@github.com/onap/so',
    'https://github.com/onap',
    'https://github.com/onap/so/',
    'https://github.com/onap/so/tree/main',
    'https://github.com/onap/so?x=1',
    'https://github.com/onap/so#x',
    'not a url',
  ])('rejects %s', (url) => {
    expect(isGithubRepoUrl(url)).toBe(false);
  });
});
