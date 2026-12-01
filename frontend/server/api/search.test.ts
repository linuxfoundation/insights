// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockFetchFromTinybird = vi.fn();

vi.mock('~~/server/data/tinybird/tinybird', () => ({
  fetchFromTinybird: (...args: unknown[]) => mockFetchFromTinybird(...args),
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn((error) => error);
global.getQuery = vi.fn(() => ({ query: 'kube' }));

type Handler = (event: H3Event) => Promise<Record<string, unknown[]>>;
let handler: Handler;

beforeAll(async () => {
  handler = (await import('./search')).default as unknown as Handler;
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe('GET /api/search', () => {
  it.each([
    ['queue full', new Error('Semaphore queue is full')],
    ['429', { statusCode: 429, message: 'Too Many Requests' }],
    ['5xx', { statusCode: 502, message: 'Bad Gateway' }],
  ])('responds 503 instead of empty results when Tinybird fails (%s)', async (_label, error) => {
    mockFetchFromTinybird.mockRejectedValue(error);

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 503 });
  });

  it('returns grouped results when Tinybird succeeds', async () => {
    mockFetchFromTinybird.mockResolvedValue({
      data: [{ type: 'project', id: '1', name: 'Kubernetes', slug: 'k8s', logo: null }],
    });

    const res = await handler({} as H3Event);

    expect(res.projects).toEqual([
      { id: '1', name: 'Kubernetes', slug: 'k8s', logo: null, status: undefined },
    ]);
    expect(res.repositories).toEqual([]);
  });
});
