// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockCreateGitHubIssue = vi.fn();
const mockCreateInternalIssue = vi.fn();
const mockClaimQuota = vi.fn();
const mockReleaseQuota = vi.fn();

vi.mock('~~/server/data/github/github.api', () => ({
  createGitHubIssue: (...args: unknown[]) => mockCreateGitHubIssue(...args),
  createInternalIssue: (...args: unknown[]) => mockCreateInternalIssue(...args),
}));
vi.mock('~~/server/utils/log', () => ({ logError: vi.fn() }));
vi.mock('~~/server/utils/quota', async (importActual) => ({
  ...(await importActual<typeof import('~~/server/utils/quota')>()),
  claimQuota: (...args: unknown[]) => mockClaimQuota(...args),
}));

global.defineEventHandler = vi.fn((handler) => handler) as never;
global.readBody = vi.fn(async () => ({
  area: 'Overview',
  widget: 'Health score',
  url: 'https://insights.linuxfoundation.org/project/k8s',
  description: 'Wrong number',
  steps: '',
  expectations: '',
  pageTitle: 'Kubernetes',
})) as never;

let handler: (event: H3Event) => Promise<string>;

beforeAll(async () => {
  handler = (await import('./index.post')).default as unknown as typeof handler;
});

beforeEach(() => {
  vi.clearAllMocks();
  mockClaimQuota.mockResolvedValue(mockReleaseQuota);
  mockCreateGitHubIssue.mockResolvedValue({ html_url: 'https://github.com/x/y/issues/9' });
  mockCreateInternalIssue.mockResolvedValue(undefined);
});

const event = { context: { user: { sub: 'auth0|jdoe' } } } as unknown as H3Event;

describe('POST /api/report', () => {
  it('claims the shared report quota before opening the issue', async () => {
    await expect(handler(event)).resolves.toBe('https://github.com/x/y/issues/9');

    expect(mockClaimQuota).toHaveBeenCalledWith(
      event,
      expect.objectContaining({ name: 'report-issue' }),
      [],
    );
    expect(mockClaimQuota.mock.invocationCallOrder[0]).toBeLessThan(
      mockCreateGitHubIssue.mock.invocationCallOrder[0]!,
    );
  });

  it('opens no issue when the quota refuses the request', async () => {
    mockClaimQuota.mockRejectedValue({ statusCode: 429 });

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 429 });
    expect(mockCreateGitHubIssue).not.toHaveBeenCalled();
  });

  it('gives the quota back when the public issue fails', async () => {
    mockCreateGitHubIssue.mockRejectedValue(new Error('boom'));

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 502 });
    expect(mockReleaseQuota).toHaveBeenCalledOnce();
  });
});
