// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll } from 'vitest';

const mockFindById = vi.fn();
const mockFindBySsoUserId = vi.fn();

vi.mock('~~/server/repo/communityCollection.repo', () => ({
  CommunityCollectionRepository: class {
    findBySsoUserId = mockFindBySsoUserId;
  },
}));

vi.mock('~~/server/repo/insightsSsoUser.repo', () => ({
  InsightsSsoUserRepository: class {
    findById = mockFindById;
  },
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn((error) => error);
global.getQuery = vi.fn().mockReturnValue({});

type Handler = (event: H3Event) => Promise<unknown>;

let myHandler: Handler;

beforeAll(async () => {
  myHandler = (await import('./my.get')).default as unknown as Handler;
});

describe('GET /api/collection/community/my', () => {
  it('loads the owner and their collections by the full sub', async () => {
    mockFindById.mockResolvedValue({ id: 'github|owner', displayName: 'Owner' });
    mockFindBySsoUserId.mockResolvedValue({ data: [], total: 0 });
    const event = {
      context: { user: { sub: 'github|owner' }, cmDbPool: {} },
    } as unknown as H3Event;

    await myHandler(event);

    expect(mockFindById).toHaveBeenCalledWith('github|owner');
    expect(mockFindBySsoUserId).toHaveBeenCalledWith('github|owner', expect.anything());
  });
});
