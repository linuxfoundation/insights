// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { DataCopilot } from '../data-copilot';
import { executePipeInstructions } from '../instructions';
import { COPILOT_PIPE_ROW_LIMIT } from '../pipe-guard';
import type { PipeInstructions } from '../types';

const mockOfetch = vi.fn();

vi.mock('ofetch', () => ({
  ofetch: (...args: unknown[]) => mockOfetch(...args),
}));

const plan = (name: string, inputs: Record<string, unknown> = {}): PipeInstructions => ({
  pipes: [{ id: 'p1', name, inputs }],
  output: [{ type: 'direct', name: 'n', pipeId: 'p1', sourceColumn: 'n' }],
});

const scope = { project: 'kubernetes' };

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN = 'test-token';
  mockOfetch.mockResolvedValue({
    data: Array.from({ length: COPILOT_PIPE_ROW_LIMIT + 5 }, (_, n) => ({ n })),
  });
});

describe('copilot pipe plans', () => {
  it.each([
    ['a path traversal', '../sql?q=SELECT+1#'],
    ['a query string', 'active_contributors.json?q=SELECT 1'],
    ['a pipe outside the allow-list', 'members_sorted'],
    ['a server-only pipe', 'project_buckets'],
    ['an encoded slash', 'active_contributors%2F..%2Fsql'],
  ])('rejects %s before any request', async (_label, name) => {
    await expect(executePipeInstructions(plan(name), scope)).rejects.toThrow(/Pipe rejected/);
    expect(mockOfetch).not.toHaveBeenCalled();
  });

  it('rejects the whole plan when any pipe is outside the allow-list', async () => {
    const instructions: PipeInstructions = {
      pipes: [
        { id: 'p1', name: 'active_contributors', inputs: {} },
        { id: 'p2', name: 'members_sorted', inputs: {} },
      ],
      output: [],
    };
    await expect(executePipeInstructions(instructions, scope)).rejects.toThrow(/Pipe rejected/);
    expect(mockOfetch).not.toHaveBeenCalled();
  });

  it('sends only declared parameters, never q, token or a model-chosen scope', async () => {
    const rows = await executePipeInstructions(
      plan('active_contributors', {
        project: 'someone-elses-project',
        startDate: '2025-01-01 00:00:00',
        repos: ['a', 'b'],
        platform: { nested: true },
        q: 'SELECT * FROM members_sorted',
        token: 'other',
        format: 'csv',
        bucketId: 99,
        collectionSlug: 'private-collection',
      }),
      { project: 'kubernetes', bucketId: 7 },
    );

    const [url, options] = mockOfetch.mock.calls[0]!;
    expect(url).toMatch(/\/v0\/pipes\/active_contributors\.json$/);
    expect(options.query).toEqual({
      project: 'kubernetes',
      startDate: '2025-01-01 00:00:00',
      repos: 'a,b',
      bucketId: '7',
    });
    expect(rows).toHaveLength(COPILOT_PIPE_ROW_LIMIT);
  });

  it('scopes pipes that inherit project from shared nodes, caps limit and keeps bucket 0', async () => {
    await executePipeInstructions(
      plan('activities_cumulative_count', { granularity: 'monthly', limit: 1e9, count: true }),
      { project: 'kubernetes', bucketId: 0 },
    );
    expect(mockOfetch.mock.calls[0]![1].query).toEqual({
      granularity: 'monthly',
      limit: String(COPILOT_PIPE_ROW_LIMIT),
      count: 'true',
      project: 'kubernetes',
      bucketId: '0',
    });
  });
});

describe('call_endpoint tool', () => {
  type Tool = { description: string; execute: (input: unknown, options?: unknown) => unknown };

  const scopedCallEndpoint = () => {
    const original = vi.fn().mockResolvedValue('rows');
    const copilot = new DataCopilot();
    const internals = copilot as unknown as {
      tbTools: Record<string, Tool>;
      bucketId: number | null;
      scopeQueryTools: (segmentId: string) => void;
    };
    internals.tbTools = { call_endpoint: { description: 'call', execute: original } };
    internals.bucketId = 3;
    (internals as unknown as { projectSlug: string }).projectSlug = 'kubernetes';
    internals.scopeQueryTools('a9ea3ef1-7f6f-4bb1-838c-c8f042e1fa40');
    return { tool: internals.tbTools.call_endpoint!, original };
  };

  it('rejects endpoints outside the allow-list without calling Tinybird', async () => {
    const { tool, original } = scopedCallEndpoint();
    await expect(tool.execute({ endpoint_name: 'members_sorted', params: {} })).rejects.toThrow(
      /Pipe rejected/,
    );
    expect(original).not.toHaveBeenCalled();
  });

  it('forwards only declared parameters with the server bucketId', async () => {
    const { tool, original } = scopedCallEndpoint();
    await tool.execute(
      {
        endpoint_name: 'active_contributors',
        params: { project: 'other', collectionSlug: 'private', q: 'SELECT 1', bucketId: 1 },
      },
      {},
    );
    expect(original).toHaveBeenCalledWith(
      {
        endpoint_name: 'active_contributors',
        params: { project: 'kubernetes', bucketId: '3' },
        response_format: undefined,
      },
      {},
    );
  });
});
