// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { generateChartConfig } from '../chart/generator';
import { DataCopilot } from '../data-copilot';
import { executePipeInstructions, executeTextToSqlInstructions } from '../instructions';

const { mockOfetch, mockGenerateObject, mockRouterExecute } = vi.hoisted(() => ({
  mockOfetch: vi.fn(),
  mockGenerateObject: vi.fn(),
  mockRouterExecute: vi.fn(),
}));

vi.mock('ofetch', () => ({ ofetch: (...args: unknown[]) => mockOfetch(...args) }));
vi.mock('ai', () => ({ generateObject: (...args: unknown[]) => mockGenerateObject(...args) }));
vi.mock('@ai-sdk/amazon-bedrock', () => ({ createAmazonBedrock: () => () => ({}) }));
vi.mock('../agents', () => ({
  RouterAgent: class {
    execute = mockRouterExecute;
  },
  TextToSqlAgent: class {},
  PipeAgent: class {},
  AuditorAgent: class {},
}));

const usage = { inputTokens: 1200, outputTokens: 300 };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN = 'test-token';
});

describe('Tinybird fetches', () => {
  it('pass the request signal and stop the pipe plan once it is aborted', async () => {
    const controller = new AbortController();
    mockOfetch.mockImplementation(async () => {
      controller.abort(new Error('Client disconnected'));
      throw new Error('aborted');
    });
    const plan = {
      pipes: [
        { id: 'p1', name: 'active_contributors', inputs: {} },
        { id: 'p2', name: 'active_contributors', inputs: {} },
      ],
      output: [],
    };

    await expect(
      executePipeInstructions(plan, { project: 'k8s' }, controller.signal),
    ).rejects.toThrow('Client disconnected');
    expect(mockOfetch).toHaveBeenCalledTimes(1);
    expect(mockOfetch.mock.calls[0]![1].signal).toBeInstanceOf(AbortSignal);
  });

  it('pass the request signal to SQL execution', async () => {
    mockOfetch.mockResolvedValue({ data: [] });
    const controller = new AbortController();
    await executeTextToSqlInstructions(
      'SELECT count() FROM pull_requests_analyzed',
      'a9ea3ef1-7f6f-4bb1-838c-c8f042e1fa40',
      controller.signal,
    );

    const signal = mockOfetch.mock.calls[0]![1].signal as AbortSignal;
    controller.abort();
    expect(signal.aborted).toBe(true);
  });
});

describe('DataCopilot model calls', () => {
  const runRouter = (copilot: DataCopilot) =>
    (copilot as unknown as { runRouterAgent: (input: object) => Promise<unknown> }).runRouterAgent({
      messages: [],
    });

  it('pass the abort signal to the agent and record its token usage', async () => {
    const controller = new AbortController();
    const onUsage = vi.fn();
    mockRouterExecute.mockResolvedValue({ next_action: 'stop', usage });

    await runRouter(new DataCopilot({ abortSignal: controller.signal, onUsage }));

    expect(onUsage).toHaveBeenCalledWith(usage);
    const { abortSignal } = mockRouterExecute.mock.calls[0]![0];
    controller.abort();
    expect(abortSignal.aborted).toBe(true);
  });

  it('cancel the rest of the run once the token budget is spent', async () => {
    const budgetError = new Error('Daily Copilot token budget reached.');
    mockRouterExecute.mockResolvedValue({ next_action: 'stop', usage });
    const copilot = new DataCopilot({ onUsage: vi.fn().mockRejectedValue(budgetError) });

    await expect(runRouter(copilot)).rejects.toBe(budgetError);

    const { abortSignal } = mockRouterExecute.mock.calls[0]![0];
    expect(abortSignal.aborted).toBe(true);
    expect(abortSignal.reason).toBe(budgetError);
  });
});

describe('chart generation', () => {
  it('passes the abort signal to the model and records its token usage', async () => {
    const abortSignal = new AbortController().signal;
    const onUsage = vi.fn();
    mockGenerateObject.mockResolvedValue({ object: {}, usage });
    const results = Array.from({ length: 5 }, (_, i) => ({
      date: `2026-0${i + 1}-01`,
      count: i,
    }));

    await generateChartConfig(results, 'monthly count', undefined, { abortSignal, onUsage });

    expect(mockGenerateObject).toHaveBeenCalledWith(expect.objectContaining({ abortSignal }));
    expect(onUsage).toHaveBeenCalledWith(usage);
  });
});
