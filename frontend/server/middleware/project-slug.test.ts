// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import { beforeAll, describe, expect, it, vi } from 'vitest';

global.defineEventHandler = vi.fn((handler) => handler) as never;
global.createError = vi.fn((input) =>
  Object.assign(new Error(input.statusMessage), input),
) as never;

let handler: (event: H3Event) => void;

beforeAll(async () => {
  handler = (await import('./project-slug')).default as never;
});

const eventFor = (path: string) => ({ path }) as H3Event;

describe('project slug middleware', () => {
  it.each([
    '/api/project//overview/health-score',
    '/api/project//overview/health-score-overview?repos=a',
    '/api/project/%20/security/vulnerabilities',
    '/api/project/-bad/overview/health-score-v2',
    '/api/project/a%2Fb/overview/health-score',
    '/api/project/%E0%A4%A',
  ])('rejects %s with 400', (path) => {
    expect(() => handler(eventFor(path))).toThrow(expect.objectContaining({ statusCode: 400 }));
  });

  it.each([
    '/api/project',
    '/api/project/',
    '/api/project?limit=10',
    '/api/project/collections',
    '/api/project/kubernetes',
    '/api/project/k8s/overview/health-score?startDate=2024-01-01',
    '/api/project/node.js_core-v2/docs-readiness/summary',
    '/api/widget/development/pull-requests?project=',
  ])('allows %s', (path) => {
    expect(() => handler(eventFor(path))).not.toThrow();
  });
});
