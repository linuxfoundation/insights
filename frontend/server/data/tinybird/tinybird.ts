// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import { DateTime } from 'luxon';

import {
  AbandonedQueryError,
  CallerQueueFullError,
  CallerQueueTimeoutError,
  createCallerSlots,
  createTinybirdClient,
  TinybirdClientError,
  TinybirdEmptyScopeError,
  TinybirdQueueFullError,
  TinybirdQueueTimeoutError,
  type TinybirdLogLevel,
  type TinybirdResponse,
  BucketCacheStorage,
} from '@lfx-insights/tinybird-client';
import type { RateLimiterConfig } from '~~/server/types/rate-limiter';
import { getClientKey } from '~~/server/utils/rate-limiter';

import { getBucketIdForProject } from './bucket-cache';

export type { TinybirdResponse };

function createNitroRedisAdapter(): BucketCacheStorage | undefined {
  if (!process.env.NUXT_REDIS_URL) return undefined;
  return {
    async getItem(key: string) {
      return useStorage('redis').getItem<number>(key);
    },
    async setItem(key: string, value: number, options?: { ttl?: number }) {
      await useStorage('redis').setItem(key, value, options);
    },
    async removeItem(key: string) {
      await useStorage('redis').removeItem(key);
    },
    async getKeys(prefix: string) {
      return useStorage('redis').getKeys(prefix);
    },
  };
}

export const client = createTinybirdClient({
  baseUrl: process.env.NUXT_TINYBIRD_BASE_URL ?? 'https://api.us-west-2.aws.tinybird.co',
  token: process.env.NUXT_TINYBIRD_TOKEN!,
  maxConcurrent: parseInt(process.env.NUXT_TINYBIRD_MAX_CONCURRENT ?? '35', 10),
  maxQueueSize: parseInt(process.env.NUXT_TINYBIRD_MAX_QUEUE_SIZE ?? '500', 10),
  queueTimeoutMs: parseInt(process.env.NUXT_TINYBIRD_QUEUE_TIMEOUT_MS ?? '10000', 10),
  slowRequestThresholdMs: parseInt(
    process.env.NUXT_TINYBIRD_SLOW_REQUEST_THRESHOLD_MS ?? '5000',
    10,
  ),
  latencyBackoff: process.env.NUXT_TINYBIRD_LATENCY_BACKOFF === 'false' ? false : {},
  logLevel: process.env.NUXT_TINYBIRD_LOG_LEVEL as TinybirdLogLevel | undefined,
  bucketCache: createNitroRedisAdapter(),
});

// Bounds the queries one client address can hold in the pod's shared queue, as the public API does per LFID.
const callerSlots = createCallerSlots({
  slots: parseInt(process.env.NUXT_TINYBIRD_CALLER_SLOTS ?? '10', 10),
  queueLimit: parseInt(process.env.NUXT_TINYBIRD_CALLER_QUEUE_LIMIT ?? '150', 10),
  waitMs: parseInt(process.env.NUXT_TINYBIRD_CALLER_WAIT_MS ?? '15000', 10),
});

// Requests with a failed query, whose remaining queries would only feed an answer nobody gets.
const failedRequests = new WeakSet<H3Event>();

function currentEvent(): H3Event | null {
  try {
    return useEvent();
  } catch {
    return null;
  }
}

async function inCallerSlot<T>(run: () => Promise<T>): Promise<T> {
  const event = currentEvent();
  if (!event) {
    return run();
  }
  const { secret } = useRuntimeConfig().rateLimiter as RateLimiterConfig;
  const abandoned = () => failedRequests.has(event) || event.node.req.socket?.destroyed === true;
  try {
    return await callerSlots.run(getClientKey(event, secret), abandoned, run);
  } catch (error) {
    failedRequests.add(event);
    throw error;
  }
}

type DateTimeOrPrimitive =
  | string
  | number
  | boolean
  | string[]
  | number[]
  | DateTime
  | undefined
  | null;

const EARLIEST_QUERY_DATE = DateTime.utc(1970, 1, 1);

// Caller-supplied dates are checked before they can turn into an arbitrary Tinybird range.
function assertQueryDate(key: string, value: DateTime): void {
  if (!value.isValid || value < EARLIEST_QUERY_DATE || value > DateTime.utc().plus({ years: 1 })) {
    throw createError({ statusCode: 400, statusMessage: `Invalid ${key}` });
  }
}

function serializeQuery(
  query: Record<string, DateTimeOrPrimitive>,
): Record<string, string | number | boolean | string[] | number[] | undefined | null> {
  return Object.fromEntries(
    Object.entries(query).map(([k, v]) => {
      if (!(v instanceof DateTime)) return [k, v];
      assertQueryDate(k, v);
      return [k, v.toFormat('yyyy-MM-dd 00:00:00')];
    }),
  );
}

function isLocalQueueRejection(err: TinybirdClientError): boolean {
  return err instanceof TinybirdQueueFullError || err instanceof TinybirdQueueTimeoutError;
}

function toH3Error(err: unknown, target: string): never {
  if (
    err instanceof CallerQueueFullError ||
    err instanceof CallerQueueTimeoutError ||
    err instanceof AbandonedQueryError
  ) {
    throw createError({ statusCode: 429, statusMessage: 'Too many requests, try again shortly' });
  }
  if (err instanceof TinybirdClientError) {
    if (err instanceof TinybirdEmptyScopeError) {
      throw createError({ statusCode: 400, statusMessage: 'Missing project or collection' });
    }
    if (isLocalQueueRejection(err)) {
      throw createError({
        statusCode: err.statusCode,
        statusMessage: 'Server busy, try again shortly',
      });
    }
    // err.message can include up to 300 chars of the upstream response body - log it
    // server-side only, and send clients a fixed message so Tinybird diagnostics/query
    // details are never exposed through public endpoints that rethrow this error.
    console.error(`Tinybird request failed (${err.statusCode}, ${target}): ${err.message}`);
    throw createError({ statusCode: err.statusCode, statusMessage: 'Tinybird request failed' });
  }
  throw err;
}

export async function fetchFromTinybird<T>(
  path: string,
  query: Record<string, DateTimeOrPrimitive>,
): Promise<TinybirdResponse<T>> {
  // Validates dates before the bucket lookup or a caller slot is spent on a bad request.
  const params = serializeQuery(query);

  // Fetch and add bucketId if query contains a project parameter
  // Tinybird will route the request to the correct bucket that contains the data for that project
  if (
    query.project &&
    typeof query.project === 'string' &&
    !query.bucketId &&
    path !== '/v0/pipes/project_buckets.json'
  ) {
    try {
      const bucketId = await getBucketIdForProject(query.project, fetchFromTinybird);
      if (bucketId !== null) {
        query.bucketId = bucketId;
        params.bucketId = bucketId;
      } else {
        throw createError({
          statusCode: 404,
          statusMessage: `Project not found: ${query.project}`,
        });
      }
    } catch (error: unknown) {
      // Re-throw all classified Tinybird errors (401/403/404/429/5xx) instead of
      // masking auth/permission failures as a missing project.
      if (error && typeof error === 'object' && 'statusCode' in error) {
        throw error;
      }
      console.warn(`Failed to fetch bucketId for project ${query.project}:`, error);
      // Continue without bucketId for other errors
    }
  }

  // Collection bucket routing is handled internally by client.fetch (via the
  // bucketCache adapter passed into createTinybirdClient) - no local pre-resolution
  // needed here, unlike the project case above which chart.ts also depends on directly.

  try {
    return await inCallerSlot(() => client.fetch<T>(path, params));
  } catch (e) {
    toH3Error(e, path);
  }
}

export async function postToTinybird<T>(
  path: string,
  params: Record<string, DateTimeOrPrimitive>,
): Promise<TinybirdResponse<T>> {
  try {
    const body = serializeQuery(params);
    return await inCallerSlot(() => client.post<T>(path, body));
  } catch (e) {
    toH3Error(e, path);
  }
}

export async function addDataToTinybirdDatasource(
  datasource: string,
  data: object,
): Promise<boolean> {
  try {
    return await client.ingest(datasource, data);
  } catch (e) {
    toH3Error(e, datasource);
  }
}
