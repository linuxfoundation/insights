// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from 'vitest';

const collectionExists = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/collections-db.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/collections-db.js')>()),
  collectionExists,
}));

import { PeriodQuery } from '../src/schemas/common.js';
import {
  atDate,
  collectionRoutePath,
  collectionStub,
  mockFetch,
  pipeCalls,
  projectPath,
  tinybirdStub,
  useApp,
  type OpenApiDoc,
} from './helpers/tinybird.js';

// Both pipes keep a record when `startDate <= day < endDate`, so the API forwards the two days
// unchanged and the period follows the contract every other route publishes.
const families = [
  { name: 'popularity/search-queries', query: '' },
  { name: 'popularity/package-metrics', query: '&granularity=monthly' },
];
const scopes = [
  { scope: 'project', url: (name: string) => `/v1-alpha/projects/kubernetes/${name}` },
  { scope: 'collection', url: (name: string) => `/v1-alpha/collections/cncf/${name}` },
];
const cases = families.flatMap((family) => scopes.map((scope) => ({ ...family, ...scope })));

const { get } = useApp();

beforeEach(() => {
  collectionExists.mockReset();
  collectionExists.mockResolvedValue(true);
  mockFetch.mockImplementation(tinybirdStub(() => []));
});

const stubFor = (scope: string) =>
  scope === 'collection' ? collectionStub(() => []) : tinybirdStub(() => []);

const currentCalls = (startDate: string) =>
  pipeCalls().filter((call) => call.searchParams.get('startDate') === `${startDate} 00:00:00`);

describe.each(cases)('$name, $scope route', ({ name, query, scope, url }) => {
  const request = (dates: string) => get(`${url(name)}?${dates}${query}`);

  beforeEach(() => {
    mockFetch.mockImplementation(stubFor(scope));
  });

  it('sends startDate as the first day in and endDate as the first day out', async () => {
    const res = await request('startDate=2025-01-01&endDate=2025-04-01');
    expect(res.statusCode).toBe(200);
    const current = currentCalls('2025-01-01');
    expect(current.length).toBeGreaterThan(0);
    for (const call of current) {
      expect(call.searchParams.get('endDate')).toBe('2025-04-01 00:00:00');
    }
  });

  it('accepts tomorrow as endDate, so the period takes in today, and refuses the day after', async () => {
    await atDate('2025-09-21T12:00:00Z', async () => {
      const tomorrow = await request('startDate=2025-09-01&endDate=2025-09-22');
      expect(tomorrow.statusCode).toBe(200);
      const current = currentCalls('2025-09-01');
      expect(current.length).toBeGreaterThan(0);
      for (const call of current) {
        expect(call.searchParams.get('endDate')).toBe('2025-09-22 00:00:00');
      }

      mockFetch.mockClear();
      const after = await request('startDate=2025-09-01&endDate=2025-09-23');
      expect(after.statusCode).toBe(400);
      expect(after.json().code).toBe('invalid_request');
      expect(mockFetch).not.toHaveBeenCalled();
    });
  });

  it('accepts 2000-01-01 as startDate and refuses the day before', async () => {
    const first = await request('startDate=2000-01-01&endDate=2000-02-01');
    expect(first.statusCode).toBe(200);
    expect(currentCalls('2000-01-01').length).toBeGreaterThan(0);

    mockFetch.mockClear();
    const before = await request('startDate=1999-12-31&endDate=2000-02-01');
    expect(before.statusCode).toBe(400);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('publishes the shared startDate and endDate descriptions', async () => {
    const spec = (await get('/v1-alpha/openapi.json')).json<OpenApiDoc>();
    const path = scope === 'collection' ? collectionRoutePath(name) : projectPath(name);
    const parameters = spec.paths[path]?.get?.parameters ?? [];
    for (const param of ['startDate', 'endDate'] as const) {
      const found = parameters.find((p) => p.name === param) as { description?: string };
      expect(found?.description, param).toBe(PeriodQuery.properties[param].description);
    }
  });
});

describe('package-metrics comparison period', () => {
  it('ends at startDate, so the two periods share no day', async () => {
    await get(
      '/v1-alpha/projects/kubernetes/popularity/package-metrics?startDate=2025-01-01&endDate=2025-04-01&granularity=monthly',
    );
    const previous = pipeCalls().filter(
      (call) => call.searchParams.get('endDate') === '2025-01-01 00:00:00',
    );
    expect(previous).toHaveLength(1);
  });
});
