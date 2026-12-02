// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createHash } from 'node:crypto';

import tracer from 'dd-trace';
import type {
  FastifyBaseLogger,
  FastifyInstance,
  FastifyReply,
  FastifyRequest,
  RouteOptions,
} from 'fastify';

import { dropRedisClient, getRedisClient, withTimeout, type RedisClient } from './clients/redis.js';
import { count } from './metrics.js';

// The two tiers of frontend/setup/caching.ts (ADR-0013).
export const LONG_TTL_SECONDS = 86_400;
export const SHORT_TTL_SECONDS = 3_600;

// Matched against the route template without its version prefix. The OSS index is checked first:
// its collections are curated index data, unlike user collections.
const LONG_ROUTES = /^\/(categories|leaderboards|oss-index)(\/|$)/;
// Collections stay uncached, as on the frontend, so an edit shows on the next request.
const UNCACHED_ROUTES = /(^|\/)collections(\/|$)/;
// Their metric routes take the hour like the project ones, since lib/widget-scope.ts checks the
// collection's visibility before the cache read.
const COLLECTION_METRIC_ROUTES = /^\/collections\/:slug\/(contributors|development|popularity)\//;

// Keeps a single large response from crowding the frontend's entries out of the shared Redis.
const MAX_ENTRY_BYTES = 1_000_000;
// A Redis that stops answering costs a request at most this before it falls back to Tinybird.
const REDIS_TIMEOUT_MS = 200;
// Caps what each TTL tier's entries hold in the shared Redis, however many distinct keys callers ask for.
export const CACHE_BUDGET_BYTES = 512 * 1024 ** 2;
// One caller's share of each tier, so a caller asking for ever-new keys can't spend everyone's budget.
export const CALLER_BUDGET_BYTES = CACHE_BUDGET_BYTES / 16;
// Redis's own per-key and expiry overhead, so a tiny body still counts at its real cost.
const KEY_OVERHEAD_BYTES = 128;
// Room for pod and Redis clocks that disagree about where a window ends.
const CLOCK_SKEW_SECONDS = 60;

type Lookup = 'hit' | 'miss' | 'bypass';

export function cacheTtl(routeUrl: string): number | undefined {
  const route = routeUrl.replace(/^\/[^/]+/, '');
  if (LONG_ROUTES.test(route)) {
    return LONG_TTL_SECONDS;
  }
  return UNCACHED_ROUTES.test(route) && !COLLECTION_METRIC_ROUTES.test(route)
    ? undefined
    : SHORT_TTL_SECONDS;
}

const sortedKeys = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(sortedKeys);
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortedKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
};

// Only declared query params count, since the schemas let unknown ones through and each would add
// an entry. The build keeps a deploy from serving a response an older build produced.
export function cacheKey(
  routeUrl: string,
  params: unknown,
  query: Record<string, unknown>,
  queryKeys: readonly string[],
): string {
  const declared = Object.fromEntries(queryKeys.map((key) => [key, query[key]]));
  const digest = createHash('sha256')
    .update(JSON.stringify(sortedKeys({ params, query: declared })))
    .digest('hex');
  return `insights-api:cache:${process.env.API_BUILD_SHA || 'local'}:${routeUrl}:${digest}`;
}

// Bytes written per TTL-long window; a live entry was written in the current or previous one.
const budgetKey = (ttl: number, window: number) => `insights-api:cache-bytes:${ttl}:${window}`;
const callerBudgetKey = (ttl: number, window: number, caller: string) =>
  `insights-api:cache-bytes:${ttl}:${window}:${caller}`;
const windowOf = (now: number, ttl: number) => Math.floor(now / 1000 / ttl);

// Returns false, writing nothing, when the entry would pass the tier budget or the caller's share.
export async function storeEntry(
  redis: RedisClient,
  key: string,
  entry: string,
  ttl: number,
  caller: string | null,
  now = Date.now(),
): Promise<boolean> {
  const size = Buffer.byteLength(entry) + Buffer.byteLength(key) + KEY_OVERHEAD_BYTES;
  const window = windowOf(now, ttl);
  const budgets: [string[], number][] = [
    [[budgetKey(ttl, window), budgetKey(ttl, window - 1)], CACHE_BUDGET_BYTES],
  ];
  if (caller !== null) {
    budgets.push([
      [callerBudgetKey(ttl, window, caller), callerBudgetKey(ttl, window - 1, caller)],
      CALLER_BUDGET_BYTES,
    ]);
  }
  // Separate reads and writes let concurrent misses overshoot by at most one entry each.
  const used = await redis.mGet(budgets.flatMap(([counters]) => counters));
  const over = budgets.some(
    ([, budget], i) => Number(used[2 * i] ?? 0) + Number(used[2 * i + 1] ?? 0) + size > budget,
  );
  if (over) {
    return false;
  }
  const write = redis.multi().set(key, entry, { expiration: { type: 'EX', value: ttl } });
  for (const [[counter]] of budgets) {
    write.incrBy(counter, size).expire(counter, 2 * ttl + CLOCK_SKEW_SECONDS);
  }
  await write.exec();
  return true;
}

function report(route: string, lookup: Lookup): void {
  count('cache.lookups', { endpoint: route, result: lookup });
  tracer.scope().active()?.setTag('cache.result', lookup);
}

// Wraps each cacheable GET handler, so auth, the rate limit, the tier check and validation have all
// run before a cached response goes out. Redis trouble sends the request on to Tinybird.
export function cacheResponses(log: FastifyBaseLogger) {
  return (route: RouteOptions): void => {
    const ttl = cacheTtl(route.url);
    const querySchema = route.schema?.querystring as
      | { properties?: Record<string, unknown> }
      | undefined;
    if (ttl === undefined || ![route.method].flat().includes('GET')) {
      return;
    }
    // The schema says which inputs shape a response, so a route without one is left uncached.
    if (!route.schema || (querySchema && !querySchema.properties)) {
      return;
    }
    const queryKeys = Object.keys(querySchema?.properties ?? {});
    const handler = route.handler;

    route.handler = async function cached(
      this: FastifyInstance,
      request: FastifyRequest,
      reply: FastifyReply,
    ) {
      if (request.method !== 'GET' || !process.env.API_REDIS_URL) {
        return handler.call(this, request, reply);
      }
      const redis = getRedisClient(log);
      if (!redis.isReady) {
        report(route.url, 'bypass');
        return handler.call(this, request, reply);
      }
      const key = cacheKey(
        route.url,
        request.params,
        request.query as Record<string, unknown>,
        queryKeys,
      );
      const abandon = () => dropRedisClient(redis);

      try {
        const entry = await withTimeout(redis.get(key), REDIS_TIMEOUT_MS, abandon);
        if (typeof entry === 'string') {
          const body: unknown = JSON.parse(entry);
          report(route.url, 'hit');
          return body;
        }
      } catch (err: unknown) {
        request.log.warn({ err }, 'Response cache read failed');
        report(route.url, 'bypass');
        return handler.call(this, request, reply);
      }

      report(route.url, 'miss');
      const body: unknown = await handler.call(this, request, reply);
      if (reply.statusCode !== 200) {
        return body;
      }
      // Serialized with the route's response schema before the write, so a body the schema rejects
      // fails this request instead of every request until the entry expires.
      const entry = reply.serialize(body);
      try {
        if (typeof entry === 'string' && Buffer.byteLength(entry) <= MAX_ENTRY_BYTES) {
          const stored = await withTimeout(
            storeEntry(redis, key, entry, ttl, request.username),
            REDIS_TIMEOUT_MS,
            abandon,
          );
          if (!stored) {
            count('cache.budget_skips', { endpoint: route.url });
          }
        }
      } catch (err: unknown) {
        request.log.warn({ err }, 'Response cache write failed');
      }
      return body;
    } as typeof handler;
  };
}
