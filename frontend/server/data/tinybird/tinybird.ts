// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { DateTime } from 'luxon';

import {
  createTinybirdClient,
  TinybirdClientError,
  TinybirdEmptyScopeError,
  TinybirdQueueFullError,
  TinybirdQueueTimeoutError,
  type TinybirdLogLevel,
  type TinybirdResponse,
  BucketCacheStorage,
} from '@lfx-insights/tinybird-client';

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

type DateTimeOrPrimitive =
  | string
  | number
  | boolean
  | string[]
  | number[]
  | DateTime
  | undefined
  | null;

function serializeQuery(
  query: Record<string, DateTimeOrPrimitive>,
): Record<string, string | number | boolean | string[] | number[] | undefined | null> {
  return Object.fromEntries(
    Object.entries(query).map(([k, v]) => [
      k,
      v instanceof DateTime ? (v.toFormat('yyyy-MM-dd 00:00:00') ?? '') : v,
    ]),
  );
}

function isLocalQueueRejection(err: TinybirdClientError): boolean {
  return err instanceof TinybirdQueueFullError || err instanceof TinybirdQueueTimeoutError;
}

function toH3Error(err: unknown, target: string): never {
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
    return await client.fetch<T>(path, serializeQuery(query));
  } catch (e) {
    toH3Error(e, path);
  }
}

export async function postToTinybird<T>(
  path: string,
  params: Record<string, DateTimeOrPrimitive>,
): Promise<TinybirdResponse<T>> {
  try {
    return await client.post<T>(path, serializeQuery(params));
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
