// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { generateChartConfig } from '../chart/generator';
import { DataCopilot } from '../data-copilot';
import { executePipeInstructions, executeTextToSqlInstructions } from '../instructions';

const { mockOfetch, mockGenerateObject, mockRouterExecute, mockMcpClient } = vi.hoisted(() => ({
  mockOfetch: vi.fn(),
  mockGenerateObject: vi.fn(),
  mockRouterExecute: vi.fn(),
  mockMcpClient: { tools: vi.fn(), close: vi.fn() },
}));

vi.mock('ofetch', () => ({ ofetch: (...args: unknown[]) => mockOfetch(...args) }));
vi.mock('ai', () => ({
  generateObject: (...args: unknown[]) => mockGenerateObject(...args),
  NoObjectGeneratedError: { isInstance: (e: unknown) => !!(e as { usage?: unknown })?.usage },
}));
vi.mock('@ai-sdk/amazon-bedrock', () => ({ createAmazonBedrock: () => () => ({}) }));
vi.mock('@ai-sdk/mcp', () => ({ createMCPClient: async () => mockMcpClient }));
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

  it('pass the abort signal and a per-step usage recorder to the agent', async () => {
    const controller = new AbortController();
    const onUsage = vi.fn();
    mockRouterExecute.mockImplementation(async (input) => {
      await input.onUsage(usage);
      return { next_action: 'stop' };
    });

    await runRouter(new DataCopilot({ abortSignal: controller.signal, onUsage }));

    expect(onUsage).toHaveBeenCalledWith(usage);
    const { abortSignal } = mockRouterExecute.mock.calls[0]![0];
    controller.abort();
    expect(abortSignal.aborted).toBe(true);
  });

  it('cancel the rest of the run once a step spends the token budget', async () => {
    const budgetError = new Error('Daily Copilot token budget reached.');
    let signalSeenByAgent: AbortSignal | undefined;
    mockRouterExecute.mockImplementation(async (input) => {
      signalSeenByAgent = input.abortSignal;
      // The SDK swallows onStepEnd errors, so the agent itself returns normally.
      await input.onUsage(usage).catch(() => {});
      return { next_action: 'stop' };
    });
    const copilot = new DataCopilot({ onUsage: vi.fn().mockRejectedValue(budgetError) });

    await expect(runRouter(copilot)).rejects.toBe(budgetError);
    expect(signalSeenByAgent!.aborted).toBe(true);
  });

  it('close the MCP client when the request is cancelled', async () => {
    const controller = new AbortController();
    mockMcpClient.tools.mockResolvedValue({});
    mockMcpClient.close.mockResolvedValue(undefined);
    const copilot = new DataCopilot({ abortSignal: controller.signal });
    await copilot.initialize();

    controller.abort();

    expect(mockMcpClient.close).toHaveBeenCalledTimes(1);
  });

  it('do not open an MCP client for a request that is already cancelled', async () => {
    const controller = new AbortController();
    controller.abort(new Error('Client disconnected'));

    await expect(new DataCopilot({ abortSignal: controller.signal }).initialize()).rejects.toThrow(
      'Client disconnected',
    );
    expect(mockMcpClient.tools).not.toHaveBeenCalled();
  });
});

describe('chart generation', () => {
  const results = Array.from({ length: 5 }, (_, i) => ({ date: `2026-0${i + 1}-01`, count: i }));

  it('passes the abort signal to the model and records its token usage', async () => {
    const abortSignal = new AbortController().signal;
    const onUsage = vi.fn();
    mockGenerateObject.mockResolvedValue({ object: {}, usage });
    await generateChartConfig(results, 'monthly count', undefined, { abortSignal, onUsage });

    expect(mockGenerateObject).toHaveBeenCalledWith(expect.objectContaining({ abortSignal }));
    expect(onUsage).toHaveBeenCalledWith(usage);
  });

  it('lets a spent budget reach the route instead of returning a fallback chart', async () => {
    const budgetError = new Error('Daily Copilot token budget reached.');
    mockGenerateObject.mockResolvedValue({ object: {}, usage });

    await expect(
      generateChartConfig(results, 'monthly count', undefined, {
        onUsage: vi.fn().mockRejectedValue(budgetError),
      }),
    ).rejects.toBe(budgetError);
  });

  it('charges a call whose output failed validation', async () => {
    const onUsage = vi.fn();
    mockGenerateObject.mockRejectedValue(Object.assign(new Error('no object'), { usage }));

    const chart = await generateChartConfig(results, 'monthly count', undefined, { onUsage });

    expect(chart.dataMapping).toBeNull();
    expect(onUsage).toHaveBeenCalledWith(usage);
  });

  it('rethrows a cancellation instead of returning a fallback chart', async () => {
    const controller = new AbortController();
    mockGenerateObject.mockImplementation(async () => {
      controller.abort(new Error('Client disconnected'));
      throw new Error('aborted');
    });

    await expect(
      generateChartConfig(results, 'monthly count', undefined, {
        abortSignal: controller.signal,
      }),
    ).rejects.toThrow('Client disconnected');
  });
});
