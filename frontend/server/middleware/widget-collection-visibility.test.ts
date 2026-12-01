// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockAssertVisible = vi.fn();
const mockGetQuery = vi.fn();

vi.mock('~~/server/utils/collection-visibility', () => ({
  assertCollectionVisible: (...args: unknown[]) => mockAssertVisible(...args),
}));

global.defineEventHandler = vi.fn((handler) => handler) as never;
global.getQuery = mockGetQuery as never;

let handler: (event: H3Event) => Promise<void>;

beforeAll(async () => {
  handler = (await import('./widget-collection-visibility')).default as never;
});

beforeEach(() => {
  mockAssertVisible.mockReset();
  mockGetQuery.mockReset();
});

const eventFor = (path: string) => ({ path }) as H3Event;

describe('widget collection visibility middleware', () => {
  it('checks the collection of a collection-scoped widget request', async () => {
    mockGetQuery.mockReturnValue({ collectionSlug: ' my-list ' });
    const event = eventFor('/api/widget/popularity/packages?collectionSlug=%20my-list%20');

    await handler(event);

    expect(mockAssertVisible).toHaveBeenCalledWith(event, 'my-list');
  });

  it('lets the 404 for a hidden collection through', async () => {
    mockGetQuery.mockReturnValue({ collectionSlug: 'someone-elses-list' });
    mockAssertVisible.mockRejectedValue({ statusCode: 404 });

    await expect(handler(eventFor('/api/widget/development/pull-requests'))).rejects.toMatchObject({
      statusCode: 404,
    });
  });

  it.each([
    ['a project-scoped widget request', '/api/widget/popularity/stars', { project: 'k8s' }],
    ['an empty collectionSlug', '/api/widget/popularity/stars', { collectionSlug: '  ' }],
    [
      'a repeated collectionSlug, which the route rejects',
      '/api/widget/popularity/stars',
      { collectionSlug: ['a', 'b'] },
    ],
    ['a non-widget route', '/api/project', { collectionSlug: 'my-list' }],
  ])('skips %s', async (_label, path, query) => {
    mockGetQuery.mockReturnValue(query);

    await handler(eventFor(path));

    expect(mockAssertVisible).not.toHaveBeenCalled();
  });
});
