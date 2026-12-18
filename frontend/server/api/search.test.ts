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

  it.each([
    [undefined, 10],
    ['20', 20],
    ['5', 10],
    ['500', 100],
    ['abc', 10],
  ])(
    'asks Tinybird for one project past the limit (projectLimit=%s)',
    async (requested, expected) => {
      vi.mocked(getQuery).mockReturnValueOnce({ query: 'eve', projectLimit: requested });
      mockFetchFromTinybird.mockResolvedValue({ data: [] });

      await handler({} as H3Event);

      expect(mockFetchFromTinybird).toHaveBeenCalledWith(
        '/v0/pipes/search_collections_projects_repos.json',
        expect.objectContaining({ limit: 10, projectLimit: expected + 1, search: 'eve' }),
      );
    },
  );

  it('trims the extra project and flags that more exist', async () => {
    const data = Array.from({ length: 11 }, (_, i) => ({
      type: 'project',
      id: `${i}`,
      name: `P${i}`,
      slug: `p${i}`,
      logo: null,
    }));
    mockFetchFromTinybird.mockResolvedValue({ data });

    const res = await handler({} as H3Event);

    expect(res.projects).toHaveLength(10);
    expect(res.hasMoreProjects).toBe(true);
  });

  it('reports no more projects when the extra row is missing', async () => {
    mockFetchFromTinybird.mockResolvedValue({
      data: [{ type: 'project', id: '1', name: 'EVE', slug: 'project-eve', logo: null }],
    });

    const res = await handler({} as H3Event);

    expect(res.hasMoreProjects).toBe(false);
  });

  it.each([
    ['20', 21, 20, true],
    ['20', 15, 15, false],
    ['100', 101, 100, false],
  ])(
    'returns up to projectLimit=%s projects from %i rows',
    async (requested, rows, expected, hasMore) => {
      vi.mocked(getQuery).mockReturnValueOnce({ query: 'eve', projectLimit: requested });
      const data = Array.from({ length: rows }, (_, i) => ({
        type: 'project',
        id: `${i}`,
        name: `P${i}`,
        slug: `p${i}`,
        logo: null,
      }));
      mockFetchFromTinybird.mockResolvedValue({ data });

      const res = await handler({} as H3Event);

      expect(res.projects).toHaveLength(expected);
      expect(res.hasMoreProjects).toBe(hasMore);
    },
  );
});
