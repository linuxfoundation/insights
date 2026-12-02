// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockReadBody = vi.fn();
const mockCreate = vi.fn();
const mockWrite = vi.fn();
const mockCheckGuardrails = vi.fn();

type Locked = { name: string; description: string | null; isPrivate: boolean };
let locked: Locked;
let snapshot: Locked | undefined;
const order: string[] = [];

vi.mock('~~/server/utils/cache', () => ({ invalidateRouteCache: vi.fn() }));

vi.mock('~~/server/repo/communityCollection.repo', () => ({
  CommunityCollectionRepository: class {
    create = mockCreate;
    findOwnedState = async () => snapshot ?? locked;
    // Mirrors repo.update: run the hook on the locked row, write only if it passes.
    update = async (
      id: string,
      ssoUserId: string,
      input: unknown,
      beforeWrite?: (current: Locked) => void,
    ) => {
      order.push('lock');
      beforeWrite?.(locked);
      mockWrite(id, ssoUserId, input);
      return { id };
    };
  },
}));

vi.mock('~~/server/repo/insightsSsoUser.repo', () => ({
  InsightsSsoUserRepository: class {
    upsert = vi.fn().mockResolvedValue({ id: 'auth0|owner' });
  },
}));

vi.mock('~~/server/utils/guardrail', () => ({
  checkGuardrails: (...args: unknown[]) => {
    order.push('moderate');
    return mockCheckGuardrails(...args);
  },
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

const privateRow: Locked = { name: 'Clean', description: 'Clean', isPrivate: true };
const publicRow: Locked = { name: 'Clean', description: 'Clean', isPrivate: false };

beforeEach(() => {
  vi.clearAllMocks();
  mockCheckGuardrails.mockResolvedValue({ blocked: false });
  mockCreate.mockResolvedValue({ id: 'c1' });
  locked = privateRow;
  snapshot = undefined;
  order.length = 0;
});

describe('field types', () => {
  it.each([
    { isPrivate: 'false' },
    { isPrivate: '0' },
    { isPrivate: 0 },
    { isPrivate: null },
    { name: 'List', description: 42 },
    { name: 42 },
    { name: ['List'] },
  ])('rejects create with %j', async (body) => {
    mockReadBody.mockResolvedValue({ name: 'List', ...body });

    await expect(postHandler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it.each([
    { isPrivate: 'false' },
    { isPrivate: '0' },
    { isPrivate: 0 },
    { name: 42 },
    { description: {} },
  ])('rejects update with %j', async (body) => {
    mockReadBody.mockResolvedValue(body);

    await expect(putHandler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it('rejects an update without a body', async () => {
    mockReadBody.mockResolvedValue(undefined);

    await expect(putHandler(event)).rejects.toMatchObject({ statusCode: 400 });
    expect(mockWrite).not.toHaveBeenCalled();
  });
});

describe('blocked text never becomes public', () => {
  beforeEach(() => {
    mockCheckGuardrails.mockResolvedValue({ blocked: true, field: 'name', message: 'no' });
  });

  it.each([
    { name: 'Blocked', isPrivate: false },
    { name: 'Blocked' },
    { name: 'Clean', description: 'Blocked', isPrivate: false },
  ])('create %j', async (body) => {
    mockReadBody.mockResolvedValue(body);

    await expect(postHandler(event)).rejects.toMatchObject({ statusCode: 422 });
    expect(mockCreate).not.toHaveBeenCalled();
  });

  it.each([
    { row: privateRow, body: { isPrivate: false } },
    { row: privateRow, body: { name: 'Blocked', isPrivate: false } },
    { row: publicRow, body: { name: 'Blocked' } },
    { row: publicRow, body: { description: 'Blocked' } },
    { row: publicRow, body: { name: 'Blocked', isPrivate: false } },
  ])('update $body on isPrivate=$row.isPrivate', async ({ row, body }) => {
    locked = row;
    mockReadBody.mockResolvedValue(body);

    await expect(putHandler(event)).rejects.toMatchObject({ statusCode: 422 });
    expect(mockWrite).not.toHaveBeenCalled();
  });
});

describe('moderation decision', () => {
  it('checks the stored name when a private collection is made public', async () => {
    mockReadBody.mockResolvedValue({ isPrivate: false });

    await putHandler(event);

    expect(mockCheckGuardrails).toHaveBeenCalledWith(event, [
      { field: 'name', value: 'Clean' },
      { field: 'description', value: 'Clean' },
    ]);
    expect(mockWrite).toHaveBeenCalled();
  });

  it('moderates before taking the row lock', async () => {
    locked = publicRow;
    mockReadBody.mockResolvedValue({ name: 'Renamed' });

    await putHandler(event);

    expect(order).toEqual(['moderate', 'lock']);
    expect(mockCheckGuardrails).toHaveBeenCalledWith(event, [
      { field: 'name', value: 'Renamed' },
      { field: 'description', value: 'Clean' },
    ]);
    expect(mockWrite).toHaveBeenCalled();
  });

  it.each([{}, { name: 'Clean' }, { name: ' Clean ', description: 'Clean', isPrivate: false }])(
    'skips moderation when public text is unchanged: %j',
    async (body) => {
      locked = publicRow;
      mockReadBody.mockResolvedValue(body);

      await putHandler(event);

      expect(mockCheckGuardrails).not.toHaveBeenCalled();
      expect(mockWrite).toHaveBeenCalled();
    },
  );

  it('rejects a rename when the row was published after the unlocked read', async () => {
    snapshot = privateRow;
    locked = publicRow;
    mockReadBody.mockResolvedValue({ name: 'Renamed' });

    await expect(putHandler(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(mockCheckGuardrails).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it('rejects publishing when the text changed after moderation', async () => {
    snapshot = privateRow;
    locked = { ...privateRow, description: 'Edited elsewhere' };
    mockReadBody.mockResolvedValue({ isPrivate: false });

    await expect(putHandler(event)).rejects.toMatchObject({ statusCode: 409 });
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it('allows the write when a concurrent update made the row private', async () => {
    snapshot = publicRow;
    locked = privateRow;
    mockReadBody.mockResolvedValue({ name: 'Renamed' });

    await putHandler(event);

    expect(mockWrite).toHaveBeenCalled();
  });

  it('skips moderation for edits that stay private', async () => {
    mockReadBody.mockResolvedValue({ name: 'Renamed' });

    await putHandler(event);

    expect(mockCheckGuardrails).not.toHaveBeenCalled();
    expect(mockWrite).toHaveBeenCalled();
  });

  it('stores false only from a real boolean', async () => {
    mockReadBody.mockResolvedValue({ name: 'List', isPrivate: false });

    await postHandler(event);

    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({ isPrivate: false }));
  });
});
