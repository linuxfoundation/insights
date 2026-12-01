// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { createError, type H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll } from 'vitest';

const mockUpdateChatFeedback = vi.fn();

vi.mock('../../../repo/chat.repo', () => ({
  ChatRepository: class {
    updateChatFeedback = mockUpdateChatFeedback;
  },
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn(createError);
global.getRouterParam = vi.fn(() => 'r1');
global.readBody = vi.fn(async () => ({ feedback: 1 }));

type Handler = (event: H3Event) => Promise<unknown>;
let handler: Handler;

beforeAll(async () => {
  handler = (await import('./[id]')).default as unknown as Handler;
});

const event = {
  node: { req: { method: 'PUT' } },
  context: { user: { email: 'me@x.org' }, insightsDbPool: {} },
} as unknown as H3Event;

describe('PUT /api/chat/feedback/:id', () => {
  it("returns 404 for another user's response", async () => {
    mockUpdateChatFeedback.mockResolvedValueOnce(false);

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockUpdateChatFeedback).toHaveBeenCalledWith('r1', 1, 'me@x.org');
  });

  it("updates the caller's own response", async () => {
    mockUpdateChatFeedback.mockResolvedValueOnce(true);

    await expect(handler(event)).resolves.toMatchObject({ success: true });
  });
});
