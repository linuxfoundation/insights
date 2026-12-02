// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { createError, type H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockReadChatRequest = vi.fn();
const mockAssertConversationOwner = vi.fn();
const mockStreamingHandler = vi.fn();
const mockCreateUIMessageStream = vi.fn();
const mockEnforceChatQuota = vi.fn();
const mockEnforceChatTokenBudget = vi.fn();
const mockCopilotOptions = vi.fn();
const abortSignal = new AbortController().signal;
const recordUsage = vi.fn();

vi.mock('ai', () => ({
  createUIMessageStream: (...args: unknown[]) => mockCreateUIMessageStream(...args),
  createUIMessageStreamResponse: vi.fn(() => new Response('ok')),
}));

vi.mock('~~/lib/chat/data-copilot', () => ({
  DataCopilot: class {
    constructor(options: unknown) {
      mockCopilotOptions(options);
    }
    initialize = vi.fn();
    streamingAgentRequestHandler = mockStreamingHandler;
  },
}));

vi.mock('~~/server/repo/insightsProjects.repo', () => ({ InsightsProjectsRepository: vi.fn() }));
vi.mock('~~/server/utils/chat-quota', () => ({
  enforceChatQuota: (...args: unknown[]) => mockEnforceChatQuota(...args),
  enforceChatTokenBudget: (...args: unknown[]) => mockEnforceChatTokenBudget(...args),
}));
vi.mock('~~/server/utils/chat-abort', () => ({ createChatAbortSignal: () => abortSignal }));
vi.mock('~~/server/utils/chat-conversation', () => ({
  assertConversationOwner: (...args: unknown[]) => mockAssertConversationOwner(...args),
}));
vi.mock('~~/server/utils/chat-request', () => ({
  MAX_CHAT_QUESTION_LENGTH: 2000,
  MAX_STREAM_BODY_BYTES: 1024,
  streamRequestSchema: {},
  readChatRequest: (...args: unknown[]) => mockReadChatRequest(...args),
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn(createError);
global.setHeader = vi.fn();
global.useRuntimeConfig = vi.fn(() => ({ cmDbEnabled: false, dataCopilotDefaultSegmentId: 's1' }));

type Handler = (event: H3Event) => Promise<unknown>;
let handler: Handler;

beforeAll(async () => {
  handler = (await import('./stream')).default as unknown as Handler;
});

const event = {
  context: { user: { email: 'me@example.com' }, insightsDbPool: {} },
} as unknown as H3Event;
const conversationId = '6f1c2a0e-3b7d-4c55-9f0a-2d8e4b1c9a77';

beforeEach(() => {
  vi.clearAllMocks();
  mockReadChatRequest.mockResolvedValue({
    messages: [{ role: 'user', content: 'how many contributors?' }],
    conversationId,
    projectSlug: 'k8s',
  });
  mockCreateUIMessageStream.mockImplementation(({ execute }) => execute({ writer: {} }));
  mockEnforceChatTokenBudget.mockResolvedValue(recordUsage);
});

describe('POST /api/chat/stream', () => {
  it("returns 404 for another user's conversation before loading or appending to it", async () => {
    mockAssertConversationOwner.mockRejectedValueOnce(createError({ statusCode: 404 }));

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockAssertConversationOwner).toHaveBeenCalledWith({}, 'me@example.com', conversationId);
    expect(mockStreamingHandler).not.toHaveBeenCalled();
  });

  it("streams the caller's own conversation with their email", async () => {
    await handler(event);

    expect(mockStreamingHandler).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId, userEmail: 'me@example.com' }),
    );
  });

  it.each([
    ['quota', mockEnforceChatQuota, 429],
    ['quota store', mockEnforceChatQuota, 503],
    ['token budget', mockEnforceChatTokenBudget, 429],
  ])('stops before the agent loop when the %s check fails', async (_label, check, status) => {
    check.mockRejectedValueOnce(createError({ statusCode: status }));

    await expect(handler(event)).rejects.toMatchObject({ statusCode: status });
    expect(mockStreamingHandler).not.toHaveBeenCalled();
  });

  it('runs the agent loop with the request abort signal and token recorder', async () => {
    await handler(event);

    expect(mockCopilotOptions).toHaveBeenCalledWith({ abortSignal, onUsage: recordUsage });
  });
});
