// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, it, expect, vi, beforeEach } from 'vitest';

import {
  executePipeInstructions,
  MAX_FORMULA_DEPENDENCIES,
  MAX_PLAN_OUTPUT_COLUMNS,
} from '../instructions';
import { COPILOT_PIPE_ROW_LIMIT } from '../pipe-guard';
import type { PipeInstructions } from '../types';

const mockOfetch = vi.fn();

vi.mock('ofetch', () => ({
  ofetch: (...args: unknown[]) => mockOfetch(...args),
}));

const rowsByPipe: Record<string, Record<string, unknown>[]> = {
  active_contributors: [{ count: 150, startDate: '2025-01-06' }],
  active_organizations: [{ count: 100, startDate: '2024-12-30' }],
};

const formulaInstructions = (formula: string): PipeInstructions => ({
  pipes: [
    { id: 'p1', name: 'active_contributors', inputs: {} },
    { id: 'p2', name: 'active_organizations', inputs: {} },
  ],
  output: [
    { type: 'direct', name: 'Count', pipeId: 'p1', sourceColumn: 'count' },
    {
      type: 'formula',
      name: 'Result',
      formula,
      dependencies: [
        { variable: 'b', pipeId: 'p1', sourceColumn: 'count' },
        { variable: 'a', pipeId: 'p2', sourceColumn: 'count' },
      ],
    },
  ],
});

const dateJoinInstructions = (formula: string): PipeInstructions => ({
  pipes: [
    { id: 'p1', name: 'active_contributors', inputs: {} },
    { id: 'p2', name: 'active_organizations', inputs: {} },
  ],
  output: [
    { type: 'direct', name: 'Date', pipeId: 'p1', sourceColumn: 'startDate' },
    {
      type: 'formula',
      name: 'Result',
      formula,
      dependencies: [
        { variable: 'b', pipeId: 'p1', sourceColumn: 'count' },
        { variable: 'a', pipeId: 'p2', sourceColumn: 'startDate' },
      ],
    },
  ],
});

const resultFor = async (formula: string, build = formulaInstructions) => {
  const rows = await executePipeInstructions(build(formula), { project: 'kubernetes' });
  return rows[0]?.Result;
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN = 'test-token';
  mockOfetch.mockImplementation((url: string) => {
    const pipe = /\/v0\/pipes\/([^.]+)\.json/.exec(url)?.[1] ?? '';
    return Promise.resolve({ data: rowsByPipe[pipe] ?? [] });
  });
});

describe('executePipeInstructions formula columns', () => {
  it.each([
    ['((b - a) / a) * 100', 50],
    ['b - a', 50],
    ['b / a', 1.5],
    ['(a + b) / 2', 125],
    ['-a + 2 * b', 200],
    ['a * 0.5', 50],
  ])('computes %s from the dependency values', async (formula, expected) => {
    expect(await resultFor(formula)).toBe(expected);
  });

  it.each([
    'a.toFixed(1)',
    'Math.max(a, b)',
    'a; b',
    '[a, b]',
    'a > b ? a : b',
    'unknownName * 2',
    'constructor',
    'a +',
    '',
  ])('returns null for %j, which is not plain arithmetic', async (formula) => {
    expect(await resultFor(formula)).toBeNull();
  });

  it('leaves global state untouched when the formula contains an assignment', async () => {
    const key = '__formulaAssignmentTarget';
    expect(await resultFor(`(globalThis.${key} = 1)`)).toBeNull();
    expect(key in globalThis).toBe(false);
  });

  it('applies the same rules on the date-aligned join path', async () => {
    expect(await resultFor('b * 2', dateJoinInstructions)).toBe(300);
    expect(await resultFor('b.toString()', dateJoinInstructions)).toBeNull();
  });
});

describe('executePipeInstructions bounds', () => {
  const pipes = [
    'active_contributors',
    'active_organizations',
    'active_days',
    'activities_count',
    'contributor_retention',
  ];

  it.each([
    ['too many pipes', pipes.length + 1, 1, 1],
    ['too many output columns', 2, MAX_PLAN_OUTPUT_COLUMNS + 1, 1],
    ['too many dependencies', 2, 1, MAX_FORMULA_DEPENDENCIES + 1],
  ])('rejects a plan with %s before any request', async (_label, pipeCount, columns, deps) => {
    const instructions: PipeInstructions = {
      pipes: Array.from({ length: pipeCount }, (_, i) => ({
        id: `p${i}`,
        name: pipes[i % pipes.length]!,
        inputs: {},
      })),
      output: Array.from({ length: columns }, (_, i) => ({
        type: 'formula' as const,
        name: `c${i}`,
        formula: 'a',
        dependencies: Array.from({ length: deps }, (_, d) => ({
          variable: `v${d}`,
          pipeId: 'p1',
          sourceColumn: 'date',
        })),
      })),
    };
    await expect(executePipeInstructions(instructions, { project: 'kubernetes' })).rejects.toThrow(
      /Pipe rejected/,
    );
    expect(mockOfetch).not.toHaveBeenCalled();
  });

  it('aligns a maximal plan with unparseable dates in linear time', async () => {
    mockOfetch.mockImplementation(() =>
      Promise.resolve({
        data: Array.from({ length: 5000 }, (_, i) => ({ startDate: `not a date ${i}`, n: i })),
      }),
    );
    const instructions: PipeInstructions = {
      pipes: pipes.map((name, i) => ({ id: `p${i}`, name, inputs: {} })),
      output: [
        { type: 'direct', name: 'Date', pipeId: 'p0', sourceColumn: 'missingDate' },
        ...Array.from({ length: MAX_PLAN_OUTPUT_COLUMNS - 1 }, (_, c) => ({
          type: 'formula' as const,
          name: `c${c}`,
          formula: 'v0 + v1',
          dependencies: Array.from({ length: MAX_FORMULA_DEPENDENCIES }, (_, d) => ({
            variable: `v${d}`,
            pipeId: `p${1 + (d % (pipes.length - 1))}`,
            sourceColumn: 'startDate',
          })),
        })),
      ],
    };

    const started = performance.now();
    const rows = await executePipeInstructions(instructions, { project: 'kubernetes' });

    expect(rows).toHaveLength(COPILOT_PIPE_ROW_LIMIT);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
