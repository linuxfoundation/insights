// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockReadBody = vi.fn();
const mockFindById = vi.fn();
const mockUpdate = vi.fn();

vi.mock('~~/server/utils/cache', () => ({ invalidateRouteCache: vi.fn() }));

vi.mock('~~/server/repo/communityCollection.repo', () => ({
  CommunityCollectionRepository: class {
    findById = mockFindById;
    findOwnedState = mockFindById;
    update = mockUpdate;
  },
}));

vi.mock('~~/server/repo/insightsSsoUser.repo', () => ({
  InsightsSsoUserRepository: class {
    upsert = vi.fn().mockResolvedValue({ id: 'auth0|owner' });
  },
}));

vi.mock('~~/server/utils/guardrail', () => ({
  checkGuardrails: vi.fn().mockResolvedValue({ blocked: false }),
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn((error) => error);
global.readBody = mockReadBody;

type Handler = (event: H3Event) => Promise<unknown>;

let putHandler: Handler;

beforeAll(async () => {
  putHandler = (await import('./[id].put')).default as unknown as Handler;
});

const event = {
  context: {
    user: { sub: 'auth0|owner', name: 'Owner' },
    params: { id: 'c1' },
    cmDbPool: {},
  },
} as unknown as H3Event;

const ids = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix}${i}`);

beforeEach(() => {
  vi.clearAllMocks();
  mockFindById.mockResolvedValue({ id: 'c1', name: 'List', isPrivate: true });
  mockUpdate.mockResolvedValue({ id: 'c1' });
});

describe('collection update item cap', () => {
  it.each(['projects', 'repositoryUrls'])('rejects more than 1000 %s', async (field) => {
    mockReadBody.mockResolvedValue({ [field]: ids(1001, 'x') });

    await expect(putHandler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('accepts 1000 of each', async () => {
    mockReadBody.mockResolvedValue({ projects: ids(1000, 'p'), repositoryUrls: ids(1000, 'u') });

    await putHandler(event);

    expect(mockUpdate).toHaveBeenCalled();
  });
});
