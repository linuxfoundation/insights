// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockReadBody = vi.fn();
const mockFindById = vi.fn();
const mockCreate = vi.fn();
const mockUpdate = vi.fn();
const mockCheckGuardrails = vi.fn();

vi.mock('~~/server/utils/cache', () => ({ invalidateRouteCache: vi.fn() }));

vi.mock('~~/server/repo/communityCollection.repo', () => ({
  CommunityCollectionRepository: class {
    findById = mockFindById;
    create = mockCreate;
    update = mockUpdate;
  },
}));

vi.mock('~~/server/repo/insightsSsoUser.repo', () => ({
  InsightsSsoUserRepository: class {
    upsert = vi.fn().mockResolvedValue({ id: 'auth0|owner' });
  },
}));

vi.mock('~~/server/utils/guardrail', () => ({
  checkGuardrails: (...args: unknown[]) => mockCheckGuardrails(...args),
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn((error) => error);
global.readBody = mockReadBody;
global.setResponseStatus = vi.fn();

type Handler = (event: H3Event) => Promise<unknown>;

let postHandler: Handler;
let putHandler: Handler;

beforeAll(async () => {
  postHandler = (await import('./index.post')).default as unknown as Handler;
  putHandler = (await import('./[id].put')).default as unknown as Handler;
});

const event = {
  context: {
    user: { sub: 'auth0|owner', name: 'Owner' },
    params: { id: 'c1' },
    cmDbPool: {},
  },
} as unknown as H3Event;

beforeEach(() => {
  vi.clearAllMocks();
  mockCheckGuardrails.mockResolvedValue({ blocked: false });
  mockCreate.mockResolvedValue({ id: 'c1' });
  mockUpdate.mockResolvedValue({ id: 'c1' });
  mockFindById.mockResolvedValue({ id: 'c1', name: 'List', isPrivate: true });
});

describe('collection visibility and the content guardrail', () => {
  it.each(['false', '0', 0])('rejects create with isPrivate %j', async (isPrivate) => {
    mockReadBody.mockResolvedValue({ name: 'List', isPrivate });

    await expect(postHandler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it.each(['false', '0', 0])('rejects update with isPrivate %j', async (isPrivate) => {
    mockReadBody.mockResolvedValue({ isPrivate });

    await expect(putHandler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(mockUpdate).not.toHaveBeenCalled();
  });

  it('runs the guardrail when a collection is created public', async () => {
    mockReadBody.mockResolvedValue({ name: 'List', isPrivate: false });

    await postHandler(event);

    expect(mockCheckGuardrails).toHaveBeenCalled();
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ isPrivate: false }));
  });

  it('runs the guardrail when a private collection is made public', async () => {
    mockReadBody.mockResolvedValue({ isPrivate: false });

    await putHandler(event);

    expect(mockCheckGuardrails).toHaveBeenCalled();
    expect(mockUpdate).toHaveBeenCalledWith(
      'c1',
      'auth0|owner',
      expect.objectContaining({ isPrivate: false }),
    );
  });
});
