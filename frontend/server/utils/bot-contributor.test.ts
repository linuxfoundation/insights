// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { describe, it, expect } from 'vitest';

import { isBotContributor } from './bot-contributor';

const row = (overrides: Partial<Parameters<typeof isBotContributor>[0]> = {}) => ({
  name: 'Octocat',
  logoUrl: 'https://avatars.githubusercontent.com/u/1?v=4',
  githubHandleArray: ['octocat'],
  ...overrides,
});

describe('isBotContributor', () => {
  it.each([
    ['a bot-token handle', row({ name: 'roboclaw-bot', githubHandleArray: ['roboclaw-bot'] })],
    [
      'a bot token inside a handle',
      row({ name: 'twenty-ci-bot-public', githubHandleArray: ['twenty-ci-bot-public'] }),
    ],
    ['a bracketed bot handle', row({ githubHandleArray: ['some-app[bot]'] })],
    [
      'a GitHub App avatar',
      row({
        name: 'deployment-status-posthog',
        logoUrl: 'https://avatars.githubusercontent.com/in/2516669?v=4',
        githubHandleArray: ['deployment-status-posthog'],
      }),
    ],
    ['a bot name with no handles', row({ name: 'build-bot', githubHandleArray: [] })],
  ])('flags %s', (_label, value) => {
    expect(isBotContributor(value)).toBe(true);
  });

  it.each([
    ['a human handle', row()],
    ['bot-like substrings inside a name', row({ name: 'Botond B', githubHandleArray: ['botond'] })],
    [
      'a merged record with a human handle',
      row({ name: 'Vinayak K', githubHandleArray: ['cdk8s-automation', 'vinayak-kukreja'] }),
    ],
    [
      'a bot-like alt handle next to a human handle',
      row({ name: 'Some Human', githubHandleArray: ['roboclaw-bot', 'somehuman'] }),
    ],
  ])('keeps %s', (_label, value) => {
    expect(isBotContributor(value)).toBe(false);
  });
});
