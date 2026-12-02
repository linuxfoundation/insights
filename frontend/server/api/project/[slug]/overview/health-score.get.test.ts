// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const mockFetchHealthScoreMetrics = vi.fn();

vi.mock('~~/server/helpers/health-score.helpers', () => ({
  fetchHealthScoreMetrics: (...args: unknown[]) => mockFetchHealthScoreMetrics(...args),
  createHealthScoreSchema: vi.fn((value) => value),
}));
vi.mock('~~/server/utils/log', () => ({ logError: vi.fn() }));

global.defineEventHandler = vi.fn((handler) => handler) as never;
global.getQuery = vi.fn(() => ({})) as never;
global.createError = vi.fn((input) => input) as never;

let handler: (event: H3Event) => Promise<unknown>;

beforeAll(async () => {
  handler = (await import('./health-score.get')).default as never;
});

const event = { context: { params: { slug: 'k8s' } } } as unknown as H3Event;

describe('GET /api/project/:slug/overview/health-score', () => {
  it.each([400, 404, 429])('passes a %i from the Tinybird wrapper through', async (statusCode) => {
    mockFetchHealthScoreMetrics.mockRejectedValueOnce({ statusCode });
    await expect(handler(event)).rejects.toMatchObject({ statusCode });
  });

  it('turns an unexpected failure into a 500', async () => {
    mockFetchHealthScoreMetrics.mockRejectedValueOnce(new Error('boom'));
    await expect(handler(event)).rejects.toMatchObject({ statusCode: 500 });
  });
});
