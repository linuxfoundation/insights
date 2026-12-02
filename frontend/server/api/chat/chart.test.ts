// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { createError, type H3Event } from 'h3';
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

const mockReadBody = vi.fn();
const mockEnforceChatQuota = vi.fn();
const mockExecutePipeInstructions = vi.fn();
const mockGetBucketIdForProject = vi.fn();
const mockGenerateChartConfig = vi.fn();
const mockAssertConversationOwner = vi.fn();
const mockEnforceChatTokenBudget = vi.fn();
const abortSignal = new AbortController().signal;
const recordUsage = vi.fn();
const { BudgetError } = vi.hoisted(() => ({ BudgetError: class extends Error {} }));

vi.mock('../../../lib/chat/instructions', () => ({
  executePipeInstructions: (...args: unknown[]) => mockExecutePipeInstructions(...args),
}));

vi.mock('../../data/tinybird/bucket-cache', () => ({
  getBucketIdForProject: (...args: unknown[]) => mockGetBucketIdForProject(...args),
}));

vi.mock('../../data/tinybird/tinybird', () => ({
  fetchFromTinybird: vi.fn(),
}));

vi.mock('../../utils/request-body', () => ({
  readBoundedJsonBody: (...args: unknown[]) => mockReadBody(...args),
}));

vi.mock('../../utils/chat-quota', () => ({
  enforceChatQuota: (...args: unknown[]) => mockEnforceChatQuota(...args),
  enforceChatTokenBudget: (...args: unknown[]) => mockEnforceChatTokenBudget(...args),
  ChatTokenBudgetError: BudgetError,
}));

vi.mock('../../utils/chat-abort', () => ({ createChatAbortSignal: () => abortSignal }));

vi.mock('../../utils/chat-conversation', () => ({
  assertConversationOwner: (...args: unknown[]) => mockAssertConversationOwner(...args),
}));

vi.mock('../../repo/chat.repo', () => ({
  ChatRepository: vi.fn(),
}));

vi.mock('../../../lib/chat/chart/generator', () => ({
  generateChartConfig: (...args: unknown[]) => mockGenerateChartConfig(...args),
  modifyChartConfig: vi.fn(),
}));

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn(createError);

type Handler = (event: H3Event) => Promise<unknown>;

let handler: Handler;

beforeAll(async () => {
  handler = (await import('./chart')).default as unknown as Handler;
});

const event = { context: { user: { email: 'me@example.com' } } } as unknown as H3Event;

const pipeInstructions = {
  pipes: [{ id: 'p1', name: 'activities_count', inputs: { project: 'k8s' } }],
  output: [{ type: 'direct', name: 'Count', pipeId: 'p1', sourceColumn: 'count' }],
};

beforeEach(() => {
  vi.clearAllMocks();
  mockEnforceChatTokenBudget.mockResolvedValue(recordUsage);
  mockGenerateChartConfig.mockResolvedValue({
    isMetric: false,
    config: { type: 'bar' },
    dataMapping: [],
  });
});

describe('POST /api/chat/chart', () => {
  it('returns 400 for a body with pipe instructions and no results', async () => {
    mockReadBody.mockResolvedValue({ pipeInstructions, userQuery: 'chart this' });

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });

    expect(mockExecutePipeInstructions).not.toHaveBeenCalled();
    expect(mockGetBucketIdForProject).not.toHaveBeenCalled();
    expect(mockGenerateChartConfig).not.toHaveBeenCalled();
  });

  it('returns 413 for a missing or oversized body without generating a chart', async () => {
    mockReadBody.mockResolvedValue(undefined);

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 413 });
    expect(mockGenerateChartConfig).not.toHaveBeenCalled();
  });

  it('stops before generating when the user is over the quota', async () => {
    mockReadBody.mockResolvedValue({ results: [{ Count: 3 }], userQuery: 'chart this' });
    mockEnforceChatQuota.mockRejectedValueOnce(createError({ statusCode: 429 }));

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 429 });
    expect(mockEnforceChatQuota).toHaveBeenCalledWith(event, 'chart', { failClosed: true });
    expect(mockGenerateChartConfig).not.toHaveBeenCalled();
  });

  it('stops before generating when the daily token budget is spent', async () => {
    mockReadBody.mockResolvedValue({ results: [{ Count: 3 }], userQuery: 'chart this' });
    mockEnforceChatTokenBudget.mockRejectedValueOnce(createError({ statusCode: 429 }));

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 429 });
    expect(mockGenerateChartConfig).not.toHaveBeenCalled();
  });

  it('returns 429 when generating the chart spends the rest of the budget', async () => {
    mockReadBody.mockResolvedValue({ results: [{ Count: 3 }], userQuery: 'chart this' });
    mockGenerateChartConfig.mockRejectedValueOnce(new BudgetError('budget reached'));

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 429 });
  });

  it('builds the chart from the results in the body', async () => {
    const results = [{ Count: 3 }];
    mockReadBody.mockResolvedValue({ results, userQuery: 'chart this' });

    const res = await handler(event);

    expect(mockGenerateChartConfig).toHaveBeenCalledWith(results, 'chart this', undefined, {
      abortSignal,
      onUsage: recordUsage,
    });
    expect(res).toMatchObject({ success: true, isModification: false });
    expect(mockExecutePipeInstructions).not.toHaveBeenCalled();
  });

  it("returns 404 for another user's conversation without generating a chart", async () => {
    mockReadBody.mockResolvedValue({
      results: [{ Count: 3 }],
      userQuery: 'chart this',
      conversationId: '6f1c2a0e-3b7d-4c55-9f0a-2d8e4b1c9a77',
    });
    mockAssertConversationOwner.mockRejectedValueOnce(createError({ statusCode: 404 }));

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 404 });
    expect(mockAssertConversationOwner).toHaveBeenCalledWith(
      undefined,
      'me@example.com',
      '6f1c2a0e-3b7d-4c55-9f0a-2d8e4b1c9a77',
    );
    expect(mockGenerateChartConfig).not.toHaveBeenCalled();
  });

  it('returns 400 when the user query is missing', async () => {
    mockReadBody.mockResolvedValue({ results: [{ Count: 3 }] });

    await expect(handler(event)).rejects.toMatchObject({ statusCode: 400 });
  });
});
