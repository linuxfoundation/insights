// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetchProjectWrapped = vi.fn();
const mockFetchExcluded = vi.fn();

vi.mock('~~/server/data/tinybird/wrapped/project-wrapped', () => ({
  fetchProjectWrapped: (...args: unknown[]) => mockFetchProjectWrapped(...args),
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn((error) => error);
global.getRouterParam = vi.fn();
global.$fetch = vi.fn((url: string) => mockFetchExcluded(url)) as unknown as typeof $fetch;

let handler: (event: H3Event) => Promise<unknown>;

beforeAll(async () => {
  handler = (await import('./[slug].get')).default as unknown as typeof handler;
});

beforeEach(() => {
  vi.clearAllMocks();
  mockFetchExcluded.mockResolvedValue(['cncf', 'ACT', 'overture']);
});

describe('GET /api/wrapped/project/[slug]', () => {
  it('404s for a foundation-named project', async () => {
    vi.mocked(global.getRouterParam).mockReturnValue('cncf');
    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockFetchExcluded).toHaveBeenCalledWith('/api/wrapped/excluded-projects');
    expect(mockFetchProjectWrapped).not.toHaveBeenCalled();
  });

  it('matches slugs case-sensitively, so act is not ACT', async () => {
    vi.mocked(global.getRouterParam).mockReturnValue('act');
    mockFetchProjectWrapped.mockResolvedValue({ slug: 'act' });
    await expect(handler({} as H3Event)).resolves.toEqual({ slug: 'act' });

    vi.mocked(global.getRouterParam).mockReturnValue('ACT');
    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 404 });
  });

  it('serves a regular project', async () => {
    vi.mocked(global.getRouterParam).mockReturnValue('k8s');
    mockFetchProjectWrapped.mockResolvedValue({ slug: 'k8s' });
    await expect(handler({} as H3Event)).resolves.toEqual({ slug: 'k8s' });
  });

  it('falls back to the static list when the list lookup fails', async () => {
    mockFetchExcluded.mockRejectedValue(new Error('tinybird down'));
    mockFetchProjectWrapped.mockResolvedValue({ slug: 'cncf' });

    vi.mocked(global.getRouterParam).mockReturnValue('cncf');
    await expect(handler({} as H3Event)).resolves.toEqual({ slug: 'cncf' });

    vi.mocked(global.getRouterParam).mockReturnValue('overture');
    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 404 });
  });
});
