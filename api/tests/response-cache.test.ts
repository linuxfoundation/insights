// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import tracer from 'dd-trace';
import type { RouteOptions } from 'fastify';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { USERNAME_CLAIM } from '../src/auth.js';
import {
  CACHE_BUDGET_BYTES,
  CALLER_BUDGET_BYTES,
  cacheKey,
  cacheResponses,
  cacheTtl,
  LONG_TTL_SECONDS,
  SHORT_TTL_SECONDS,
  storeEntry,
} from '../src/response-cache.js';
import { localKeys, sign, useAuthApp } from './helpers/auth.js';
import {
  collectionStub,
  mockFetch,
  tinybirdError,
  tinybirdHost,
  tinybirdStub,
} from './helpers/tinybird.js';

// An in-memory stand-in for the commands the cache sends, plus the MULTI the rate limiter sends.
const redis = vi.hoisted(() => {
  const entries = new Map<string, string>();
  const state = { ready: true, failGet: false };
  const sets: { key: string; options: unknown }[] = [];
  const client = {
    get isReady() {
      return state.ready;
    },
    isOpen: true,
    on: () => client,
    connect: async () => client,
    destroy: () => {},
    get: vi.fn(async (key: string) => {
      if (state.failGet) {
        throw new Error('LOADING Redis is loading the dataset in memory');
      }
      return entries.get(key) ?? null;
    }),
    async set(key: string, value: string, options: unknown) {
      sets.push({ key, options });
      entries.set(key, value);
      return 'OK';
    },
    mGet: async (keys: string[]) => keys.map((key) => entries.get(key) ?? null),
    multi() {
      const writes: (() => void)[] = [];
      const chain = {
        zRemRangeByScore: () => chain,
        zAdd: () => chain,
        zCard: () => chain,
        pExpire: () => chain,
        set(key: string, value: string, options: unknown) {
          writes.push(() => {
            sets.push({ key, options });
            entries.set(key, value);
          });
          return chain;
        },
        incrBy(key: string, by: number) {
          writes.push(() => entries.set(key, String(Number(entries.get(key) ?? 0) + by)));
          return chain;
        },
        expire: () => chain,
        exec: async () => {
          writes.forEach((write) => write());
          return writes.length > 0 ? [] : [0, 1, 1, 1];
        },
      };
      return chain;
    },
  };
  return { entries, state, sets, client };
});

vi.mock('@redis/client', () => ({ createClient: () => redis.client }));

const collectionExists = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/collections-db.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/collections-db.js')>()),
  collectionExists,
}));

const increment = vi.spyOn(tracer.dogstatsd, 'increment');

const organizationRoute = '/v1-alpha/organizations/microsoft';
const projectRoute = '/v1-alpha/projects/kubernetes';
const collectionRoute = '/v1-alpha/collections/cncf/development/active-days?granularity=monthly';
const premium = { 'x-tier': 'gold' };
const microsoftRow = {
  id: '0f7c5c1e-0000-4000-8000-000000000001',
  displayName: 'Microsoft',
  logo: '',
  employeeCount: '',
  industry: '',
  description: '',
  website: '',
  domain: '',
  membership: 'Platinum',
};
const kubernetesRow = { slug: 'kubernetes', name: 'Kubernetes' };

const lookups = () =>
  increment.mock.calls
    .filter(([name]) => name === 'insights.api.cache.lookups')
    .map(([, , tags]) => (tags as { result: string }).result);

describe('route TTLs', () => {
  it('keeps the frontend tiers: a day for reference data, an hour for metrics', () => {
    for (const route of [
      '/v1-alpha/categories',
      '/v1-alpha/leaderboards',
      '/v1-alpha/leaderboards/:type',
      '/v1-alpha/oss-index/collections',
    ]) {
      expect(cacheTtl(route), route).toBe(LONG_TTL_SECONDS);
    }
    for (const route of [
      '/v1-alpha/projects/:slug',
      '/v1-alpha/projects/:slug/development/pull-requests',
      '/v1-alpha/organizations/:slug/metrics',
      '/v1-alpha/projects/:slug/security/vulnerabilities',
      '/v1-alpha/collections/:slug/contributors/active-contributors',
      '/v1-alpha/collections/:slug/development/pull-requests',
      '/v1-alpha/collections/:slug/popularity/stars',
    ]) {
      expect(cacheTtl(route), route).toBe(SHORT_TTL_SECONDS);
    }
  });

  it('leaves the collections themselves uncached, as on the frontend', () => {
    for (const route of [
      '/v1-alpha/collections',
      '/v1-alpha/collections/:slug/metrics',
      '/v1-alpha/projects/:slug/collections',
      '/v1-alpha/repositories/collections',
    ]) {
      expect(cacheTtl(route), route).toBeUndefined();
    }
  });
});

describe('cached routes', () => {
  it('leaves a route without a schema uncached, since nothing says which inputs shape it', () => {
    const handler = async () => ({});
    const route = {
      method: 'GET',
      url: '/v1-alpha/whoami',
      handler,
    } as unknown as RouteOptions;

    cacheResponses(console as never)(route);

    expect(route.handler).toBe(handler);
  });
});

describe('cache keys', () => {
  const route = '/v1-alpha/projects/:slug/popularity/stars';
  const declared = ['startDate', 'repos'];

  it('ignores query params the route does not declare and the order of the rest', () => {
    const plain = cacheKey(
      route,
      { slug: 'k8s' },
      { startDate: '2026-01-01', repos: ['a'] },
      declared,
    );

    expect(
      cacheKey(
        route,
        { slug: 'k8s' },
        { repos: ['a'], startDate: '2026-01-01', junk: 'x' },
        declared,
      ),
    ).toBe(plain);
    expect(
      cacheKey(route, { slug: 'k8s' }, { startDate: '2026-02-01', repos: ['a'] }, declared),
    ).not.toBe(plain);
    expect(
      cacheKey(route, { slug: 'envoy' }, { startDate: '2026-01-01', repos: ['a'] }, declared),
    ).not.toBe(plain);
  });

  it('starts every build on fresh keys', () => {
    vi.stubEnv('API_BUILD_SHA', 'abc123');
    const first = cacheKey(route, { slug: 'k8s' }, {}, declared);
    vi.stubEnv('API_BUILD_SHA', 'def456');

    expect(cacheKey(route, { slug: 'k8s' }, {}, declared)).not.toBe(first);
    expect(first).toMatch(
      /^insights-api:cache:abc123:\/v1-alpha\/projects\/:slug\/popularity\/stars:/,
    );
    vi.unstubAllEnvs();
  });
});

describe('cache budget', () => {
  const client = redis.client as unknown as Parameters<typeof storeEntry>[0];
  const now = Date.UTC(2026, 11, 1, 12, 30);

  beforeEach(() => {
    redis.entries.clear();
    redis.sets.length = 0;
  });

  const hour = Math.floor(now / 1000 / SHORT_TTL_SECONDS);
  const day = Math.floor(now / 1000 / LONG_TTL_SECONDS);
  const hourCounter = (window: number) => `insights-api:cache-bytes:${SHORT_TTL_SECONDS}:${window}`;
  const dayCounter = (window: number) => `insights-api:cache-bytes:${LONG_TTL_SECONDS}:${window}`;
  // A one-character key plus Redis's per-key overhead.
  const overhead = 1 + 128;

  it('counts the key and its overhead too, so tiny bodies still add up', async () => {
    for (let i = 0; i < 3; i++) {
      expect(await storeEntry(client, `k${i}`, '[]', SHORT_TTL_SECONDS, null, now)).toBe(true);
    }

    expect(redis.entries.get(hourCounter(hour))).toBe(String(3 * (2 + 2 + 128)));
  });

  it('refuses an entry that would pass its tier budget across both windows', async () => {
    redis.entries.set(hourCounter(hour - 1), String(CACHE_BUDGET_BYTES - 100 - (50 + overhead)));
    redis.entries.set(hourCounter(hour), '100');

    expect(await storeEntry(client, 'b', 'x'.repeat(51), SHORT_TTL_SECONDS, null, now)).toBe(false);
    expect(await storeEntry(client, 'f', 'x'.repeat(50), SHORT_TTL_SECONDS, null, now)).toBe(true);
    expect(redis.sets.map(({ key }) => key)).toEqual(['f']);
  });

  it('keeps each TTL tier on its own budget', async () => {
    redis.entries.set(dayCounter(day), String(CACHE_BUDGET_BYTES));

    expect(await storeEntry(client, 'd', 'x', LONG_TTL_SECONDS, null, now)).toBe(false);
    expect(await storeEntry(client, 'h', 'x', SHORT_TTL_SECONDS, null, now)).toBe(true);
    expect(redis.entries.get(dayCounter(day))).toBe(String(CACHE_BUDGET_BYTES));
  });

  it('forgets windows whose entries have all expired', async () => {
    redis.entries.set(hourCounter(hour - 2), String(CACHE_BUDGET_BYTES));

    expect(await storeEntry(client, 'k', 'x', SHORT_TTL_SECONDS, null, now)).toBe(true);
  });

  it('counts each caller against its own share as well as the tier', async () => {
    expect(await storeEntry(client, 'a', 'xx', SHORT_TTL_SECONDS, 'alice', now)).toBe(true);

    expect(redis.entries.get(`${hourCounter(hour)}:alice`)).toBe(String(2 + overhead));
    expect(redis.entries.get(hourCounter(hour))).toBe(String(2 + overhead));
  });

  it('stops caching for a caller past its share while others still get cached', async () => {
    redis.entries.set(`${hourCounter(hour - 1)}:mallory`, String(CALLER_BUDGET_BYTES - 100));
    redis.entries.set(`${hourCounter(hour)}:mallory`, '100');

    expect(await storeEntry(client, 'm', 'x', SHORT_TTL_SECONDS, 'mallory', now)).toBe(false);
    expect(await storeEntry(client, 'a', 'x', SHORT_TTL_SECONDS, 'alice', now)).toBe(true);
    expect(redis.sets.map(({ key }) => key)).toEqual(['a']);
  });
});

describe('response cache', () => {
  const get = useAuthApp(
    { authKeys: localKeys },
    {
      API_REDIS_URL: 'redis://cache.test:6379/0',
      API_TB_HOST: tinybirdHost,
      API_TB_TOKEN: 'test-token',
    },
  );
  let token: string;

  beforeEach(async () => {
    redis.entries.clear();
    redis.sets.length = 0;
    Object.assign(redis.state, { ready: true, failGet: false });
    redis.client.get.mockClear();
    increment.mockClear();
    collectionExists.mockReset();
    collectionExists.mockResolvedValue(true);
    token = `Bearer ${await sign()}`;
    mockFetch.mockImplementation(tinybirdStub(() => [microsoftRow]));
  });

  it('answers a repeated request from Redis without calling Tinybird again', async () => {
    const first = await get(organizationRoute, token, premium);
    const tinybirdCalls = mockFetch.mock.calls.length;
    const second = await get(organizationRoute, token, premium);

    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(second.body).toBe(first.body);
    expect(second.headers['content-type']).toBe(first.headers['content-type']);
    expect(second.headers['cache-control']).toBe('private, max-age=0');
    expect(mockFetch.mock.calls.length).toBe(tinybirdCalls);
    expect(redis.sets.map(({ options }) => options)).toEqual([
      { expiration: { type: 'EX', value: SHORT_TTL_SECONDS } },
    ]);
    expect(lookups()).toEqual(['miss', 'hit']);
  });

  it('shares one entry across unknown query params', async () => {
    await get(organizationRoute, token, premium);
    const tinybirdCalls = mockFetch.mock.calls.length;

    expect((await get(`${organizationRoute}?utm_source=x`, token, premium)).statusCode).toBe(200);
    expect(mockFetch.mock.calls.length).toBe(tinybirdCalls);
  });

  it('keeps the tier check ahead of the cache', async () => {
    await get(organizationRoute, token, premium);

    const basic = await get(organizationRoute, token);

    expect(basic.statusCode).toBe(403);
    expect(basic.json()).toMatchObject({ code: 'tier_forbidden' });
  });

  it('caches collection metrics and still checks the collection on every request', async () => {
    mockFetch.mockImplementation(collectionStub(() => []));
    expect((await get(collectionRoute, token)).statusCode).toBe(200);
    const tinybirdCalls = mockFetch.mock.calls.length;

    expect((await get(collectionRoute, token)).statusCode).toBe(200);
    expect(mockFetch.mock.calls.length).toBe(tinybirdCalls);

    collectionExists.mockResolvedValue(false);
    const hidden = await get(collectionRoute, token);

    expect(hidden.statusCode).toBe(404);
    expect(hidden.json()).toMatchObject({ code: 'not_found' });
    expect(collectionExists).toHaveBeenCalledTimes(3);
    expect(lookups()).toEqual(['miss', 'hit']);
  });

  it('checks a leaderboard collectionSlug ahead of the cached page', async () => {
    const route = '/v1-alpha/leaderboards/stars?collectionSlug=cncf';
    mockFetch.mockImplementation(tinybirdStub(() => []));
    expect((await get(route, token)).statusCode).toBe(200);
    expect((await get(route, token)).statusCode).toBe(200);

    collectionExists.mockResolvedValue(false);
    const hidden = await get(route, token);

    expect(hidden.statusCode).toBe(404);
    expect(collectionExists).toHaveBeenCalledTimes(3);
    expect(lookups()).toEqual(['miss', 'hit']);
  });

  it('caches reference data for a day', async () => {
    mockFetch.mockImplementation(tinybirdStub(() => []));

    expect((await get('/v1-alpha/categories', token)).statusCode).toBe(200);
    expect(redis.sets.map(({ options }) => options)).toEqual([
      { expiration: { type: 'EX', value: LONG_TTL_SECONDS } },
    ]);
  });

  it('never caches a failed request', async () => {
    mockFetch.mockImplementation(async () => tinybirdError(500));

    expect((await get(organizationRoute, token, premium)).statusCode).toBe(503);
    expect(redis.sets).toEqual([]);

    mockFetch.mockImplementation(tinybirdStub(() => [microsoftRow]));
    expect((await get(organizationRoute, token, premium)).statusCode).toBe(200);
  });

  it('never caches a body the response schema rejects', async () => {
    mockFetch.mockImplementation(tinybirdStub(() => [{ slug: 'kubernetes' }]));
    expect((await get(projectRoute, token)).statusCode).toBe(500);
    expect(redis.sets).toEqual([]);

    mockFetch.mockImplementation(tinybirdStub(() => [kubernetesRow]));
    const recovered = await get(projectRoute, token);
    expect(recovered.statusCode).toBe(200);
    expect(recovered.json()).toMatchObject({ name: 'Kubernetes' });
  });

  it('stops writing new entries once the budget is spent, and still answers', async () => {
    const hour = Math.floor(Date.now() / 1000 / SHORT_TTL_SECONDS);
    redis.entries.set(
      `insights-api:cache-bytes:${SHORT_TTL_SECONDS}:${hour - 1}`,
      String(CACHE_BUDGET_BYTES),
    );

    expect((await get(organizationRoute, token, premium)).statusCode).toBe(200);
    expect((await get(organizationRoute, token, premium)).statusCode).toBe(200);
    expect(redis.sets).toEqual([]);
    expect(lookups()).toEqual(['miss', 'miss']);
  });

  it("stops caching a caller past its share without touching other callers' writes", async () => {
    const hour = Math.floor(Date.now() / 1000 / SHORT_TTL_SECONDS);
    const counter = `insights-api:cache-bytes:${SHORT_TTL_SECONDS}:${hour}`;
    redis.entries.set(`${counter}:jdoe`, String(CALLER_BUDGET_BYTES));

    expect((await get(organizationRoute, token, premium)).statusCode).toBe(200);
    expect(redis.sets).toEqual([]);

    const other = `Bearer ${await sign({ claims: { [USERNAME_CLAIM]: 'asmith' } })}`;
    expect((await get(organizationRoute, other, premium)).statusCode).toBe(200);
    expect(redis.sets).toHaveLength(1);
    expect(Number(redis.entries.get(`${counter}:asmith`))).toBeGreaterThan(0);
  });

  it('serves from Tinybird while Redis is not ready', async () => {
    redis.state.ready = false;

    expect((await get(organizationRoute, token, premium)).statusCode).toBe(200);
    expect(redis.client.get).not.toHaveBeenCalled();
    expect(lookups()).toEqual(['bypass']);
  });

  it('serves from Tinybird when the cache read fails', async () => {
    redis.state.failGet = true;

    expect((await get(organizationRoute, token, premium)).statusCode).toBe(200);
    expect(redis.sets).toEqual([]);
    expect(lookups()).toEqual(['bypass']);
  });
});
