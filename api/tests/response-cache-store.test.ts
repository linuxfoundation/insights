// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createClient } from '@redis/client';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type { RedisClient } from '../src/clients/redis.js';
import {
  CACHE_BUDGET_BYTES,
  CALLER_BUDGET_BYTES,
  SHORT_TTL_SECONDS,
  storeEntry,
} from '../src/response-cache.js';

// The store script runs inside Redis, so these cases need a real one; CI starts it as a service.
const url = process.env.API_TEST_REDIS_URL;

describe.skipIf(!url)('cache store script', () => {
  const redis = createClient({ url }) as unknown as RedisClient;
  const ttl = SHORT_TTL_SECONDS;
  const now = Date.UTC(2026, 11, 1, 12, 30);
  const tierBytes = `insights-api:cache-bytes:${ttl}`;
  const callerBytes = (caller: string) => `${tierBytes}:${caller}`;
  const used = async (key: string) => Number((await redis.get(key)) ?? 0);
  // A body that makes the entry `bytes` in total once its key, held three times, and overhead count.
  const body = (key: string, bytes: number) => 'x'.repeat(bytes - 3 * key.length - 128);
  const store = (key: string, bytes: number, caller: string | null, at = now) =>
    storeEntry(redis, key, body(key, bytes), ttl, caller, at);

  beforeAll(async () => {
    await redis.connect();
  });
  afterAll(async () => {
    await redis.flushDb();
    redis.destroy();
  });
  beforeEach(async () => {
    await redis.flushDb();
  });

  it('counts each entry against the tier and its caller, keys and overhead included', async () => {
    expect(await store('a', 1000, 'alice')).toEqual({ stored: true, evicted: 0 });

    expect(await redis.get('a')).toBe(body('a', 1000));
    expect(await redis.ttl('a')).toBe(ttl);
    expect(await used(tierBytes)).toBe(1000);
    expect(await used(callerBytes('alice'))).toBe(1000);
  });

  it('counts a key stored twice once', async () => {
    await store('a', 1000, 'alice');
    await store('a', 1000, 'alice');

    expect(await used(tierBytes)).toBe(1000);
    expect(await used(callerBytes('alice'))).toBe(1000);
  });

  it("evicts a caller's own oldest entries past its share, leaving other callers' alone", async () => {
    await store('b', 1000, 'bob');
    const half = CALLER_BUDGET_BYTES / 2;
    await store('1', half, 'mallory', now);
    await store('2', half, 'mallory', now + 1);

    expect(await store('3', 1000, 'mallory', now + 2)).toEqual({ stored: true, evicted: 1 });

    expect(await redis.exists(['1', '2', '3', 'b'])).toBe(3);
    expect(await redis.get('1')).toBeNull();
    expect(await used(callerBytes('mallory'))).toBe(half + 1000);
    expect(await used(tierBytes)).toBe(half + 2000);
  });

  it('evicts the oldest entries of the tier once it is full, so writes never stop', async () => {
    const share = CALLER_BUDGET_BYTES;
    const callers = CACHE_BUDGET_BYTES / share;
    for (let i = 0; i < callers; i++) {
      await store(`f${i}`, share, `filler${i}`, now + i);
    }
    expect(await used(tierBytes)).toBe(CACHE_BUDGET_BYTES);

    expect(await store('v', 1000, 'victim', now + callers)).toEqual({ stored: true, evicted: 1 });

    expect(await redis.get('f0')).toBeNull();
    expect(await redis.get('v')).toBe(body('v', 1000));
    expect(await used(tierBytes)).toBe(CACHE_BUDGET_BYTES - share + 1000);
  });

  it('does not delete an entry the tier already evicted when its caller evicts it again', async () => {
    const share = CALLER_BUDGET_BYTES;
    for (let i = 0; i < CACHE_BUDGET_BYTES / share; i++) {
      await store(`f${i}`, share, i === 0 ? 'mallory' : `filler${i}`, now + i);
    }
    // The tier evicted f0; a later writer stores the same key afresh.
    await store('x', 1000, 'other', now + 100);
    await store('f0', 2000, 'other', now + 101);

    await store('m', 1000, 'mallory', now + 102);

    expect(await redis.get('f0')).toBe(body('f0', 2000));
  });

  it('forgets entries whose TTL has passed', async () => {
    await store('old', CALLER_BUDGET_BYTES, 'alice', now);

    const later = now + ttl * 1000 + 1;
    expect(await store('new', 1000, 'alice', later)).toEqual({ stored: true, evicted: 0 });
    expect(await used(tierBytes)).toBe(1000);
    expect(await used(callerBytes('alice'))).toBe(1000);
  });

  it('skips an entry larger than the caller share without evicting anything', async () => {
    await store('a', 1000, 'alice');

    expect(await store('big', CALLER_BUDGET_BYTES + 1, 'alice')).toEqual({
      stored: false,
      evicted: 0,
    });
    expect(await redis.get('big')).toBeNull();
    expect(await redis.get('a')).not.toBeNull();
  });

  it('counts a null caller against the tier only', async () => {
    await store('a', 1000, null);

    expect(await used(tierBytes)).toBe(1000);
    expect(await redis.keys(`${tierBytes}:*`)).toEqual([]);
  });
});
