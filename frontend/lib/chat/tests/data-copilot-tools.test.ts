// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { DataCopilot } from '../data-copilot';

const mockOfetch = vi.fn();

vi.mock('ofetch', () => ({
  ofetch: (...args: unknown[]) => mockOfetch(...args),
}));

const SEGMENT = 'a9ea3ef1-7f6f-4bb1-838c-c8f042e1fa40';

type Tool = { description: string; execute: (input: unknown) => Promise<unknown> };

function copilotWithTools() {
  const originalExecuteQuery = vi.fn().mockResolvedValue('unguarded');
  const copilot = new DataCopilot();
  const internals = copilot as unknown as {
    tbTools: Record<string, Tool>;
    scopeQueryTools: (segmentId: string) => void;
  };
  internals.tbTools = {
    list_datasources: { description: 'list', execute: vi.fn() },
    explore_data: { description: 'explore', execute: vi.fn() },
    text_to_sql: { description: 'text to sql', execute: vi.fn() },
    execute_query: { description: 'run sql', execute: originalExecuteQuery },
  };
  internals.scopeQueryTools(SEGMENT);
  return { tools: internals.tbTools, originalExecuteQuery };
}

describe('DataCopilot query tools', () => {
  beforeEach(() => {
    mockOfetch.mockReset();
    process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN = 'token';
  });

  it('drops the free-form query tools and keeps the others', () => {
    const { tools } = copilotWithTools();
    expect(Object.keys(tools).sort()).toEqual(['execute_query', 'list_datasources']);
  });

  it('runs execute_query through the scoped SQL path, never the original tool', async () => {
    mockOfetch.mockResolvedValue({ data: [{ c: 1 }] });
    const { tools, originalExecuteQuery } = copilotWithTools();

    const rows = await tools.execute_query!.execute({
      sql: 'SELECT count() AS c FROM pull_requests_analyzed',
    });

    expect(rows).toEqual([{ c: 1 }]);
    expect(originalExecuteQuery).not.toHaveBeenCalled();
    const body = new URLSearchParams(mockOfetch.mock.calls[0]![1].body);
    expect(body.get('q')).toContain(`__scope.segmentId = '${SEGMENT}'`);
  });

  it('rejects an out-of-scope table and a non-string sql argument without calling Tinybird', async () => {
    const { tools } = copilotWithTools();

    await expect(
      tools.execute_query!.execute({ sql: 'SELECT * FROM members_sorted' }),
    ).rejects.toThrow(/Query rejected/);
    await expect(tools.execute_query!.execute({ query: 'SELECT 1' })).rejects.toThrow(
      /Query rejected/,
    );
    expect(mockOfetch).not.toHaveBeenCalled();
  });
});
