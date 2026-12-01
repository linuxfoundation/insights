// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, it, expect } from 'vitest';

import {
  chartRequestSchema,
  MAX_CHART_CONFIG_BYTES,
  MAX_CHART_RESULT_ROWS,
  MAX_CHART_ROW_BYTES,
  MAX_CHAT_QUESTION_LENGTH,
  streamRequestSchema,
} from './chat-request';

const streamBody = {
  messages: [{ role: 'user', content: 'How many contributors last month?' }],
  projectSlug: 'kubernetes',
  projectName: 'Kubernetes',
  pipe: 'active_contributors',
  parameters: { project: 'kubernetes', granularity: 'monthly' },
  conversationId: '0b9c6d3e-2f4a-4b8e-9c1d-7e6f5a4b3c2d',
};

describe('streamRequestSchema', () => {
  it('accepts a normal copilot request', () => {
    expect(streamRequestSchema.safeParse(streamBody).success).toBe(true);
  });

  it.each([
    ['a missing project slug', { ...streamBody, projectSlug: undefined }],
    ['oversized parameters', { ...streamBody, parameters: { x: 'a'.repeat(5000) } }],
    ['a non-uuid conversation id', { ...streamBody, conversationId: 'abc' }],
    ['an unknown message role', { ...streamBody, messages: [{ role: 'system', content: 'x' }] }],
  ])('rejects %s', (_label, body) => {
    expect(streamRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('chartRequestSchema', () => {
  const results = [
    { month: '2026-11-01', contributors: 12, org: null, tags: ['a'], archived: false },
  ];

  it('accepts a normal chart request', () => {
    expect(
      chartRequestSchema.safeParse({ results, userQuery: 'Generate a chart for this data' })
        .success,
    ).toBe(true);
  });

  it.each([
    ['too many result rows', { results: Array(MAX_CHART_RESULT_ROWS + 1).fill(results[0]) }],
    ['a result that is not a row object', { results: ['x'] }],
    ['an oversized result row', { results: [{ name: 'a'.repeat(MAX_CHART_ROW_BYTES) }] }],
    ['an overlong user query', { results, userQuery: 'a'.repeat(MAX_CHAT_QUESTION_LENGTH + 1) }],
    ['overlong instructions', { results, instructions: 'a'.repeat(MAX_CHAT_QUESTION_LENGTH + 1) }],
    ['a config that does not match the chart schema', { results, currentConfig: { series: 'x' } }],
    [
      'an oversized config',
      { results, currentConfig: { title: { text: 'a'.repeat(MAX_CHART_CONFIG_BYTES) } } },
    ],
  ])('rejects %s', (_label, body) => {
    expect(chartRequestSchema.safeParse(body).success).toBe(false);
  });
});
