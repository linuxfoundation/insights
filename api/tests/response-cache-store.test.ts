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
  const meta = `insights-api:cache-meta:${ttl}`;
  const index = `insights-api:cache-index:${ttl}`;
  const used = async (field = 'bytes') => Number((await redis.hGet(meta, field)) ?? 0);
  // A body that makes the entry `bytes` in total once its key, held four times, and overhead count.
  const body = (key: string, bytes: number) => 'x'.repeat(bytes - 4 * key.length - 128);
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
    expect(await used()).toBe(1000);
    expect(await used('bytes:alice')).toBe(1000);
  });

  it('replaces the count of a key stored again, whatever its size or caller', async () => {
    await store('k', 1000, 'alice');
    await store('k', 2000, 'bob');

    expect(await used()).toBe(2000);
    expect(await used('bytes:alice')).toBe(0);
    expect(await used('bytes:bob')).toBe(2000);
    expect(await redis.zRange(`${index}:alice`, 0, -1)).toEqual([]);
  });

  it("evicts a caller's own oldest entries past its share, leaving other callers' alone", async () => {
    await store('b', 1000, 'bob');
    const half = CALLER_BUDGET_BYTES / 2;
    await store('1', half, 'mallory', now);
    await store('2', half, 'mallory', now + 1);

    expect(await store('3', 1000, 'mallory', now + 2)).toEqual({ stored: true, evicted: 1 });

    expect(await redis.get('1')).toBeNull();
    expect(await redis.exists(['2', '3', 'b'])).toBe(3);
    expect(await used('bytes:mallory')).toBe(half + 1000);
    expect(await used()).toBe(half + 2000);
  });

  it('evicts the oldest entries of the tier once it is full, so writes never stop', async () => {
    const callers = CACHE_BUDGET_BYTES / CALLER_BUDGET_BYTES;
    for (let i = 0; i < callers; i++) {
      await store(`f${i}`, CALLER_BUDGET_BYTES, `filler${i}`, now + i);
    }
    expect(await used()).toBe(CACHE_BUDGET_BYTES);

    expect(await store('v', 1000, 'victim', now + callers)).toEqual({ stored: true, evicted: 1 });

    expect(await redis.get('f0')).toBeNull();
    expect(await redis.get('v')).toBe(body('v', 1000));
    expect(await used()).toBe(CACHE_BUDGET_BYTES - CALLER_BUDGET_BYTES + 1000);
    expect(await used('bytes:filler0')).toBe(0);
    expect(await redis.zCard(`${index}:filler0`)).toBe(0);
  });

  it('never lets one caller evict a copy another caller stored', async () => {
    const callers = CACHE_BUDGET_BYTES / CALLER_BUDGET_BYTES;
    for (let i = 0; i < callers; i++) {
      await store(`f${i}`, CALLER_BUDGET_BYTES, i === 0 ? 'mallory' : `filler${i}`, now + i);
    }
    // The tier evicts mallory's f0, then another caller stores f0 afresh at the same size.
    await store('x', 1000, 'other', now + 100);
    await store('f0', CALLER_BUDGET_BYTES / 2, 'other', now + 101);

    await store('m', CALLER_BUDGET_BYTES, 'mallory', now + 102);

    expect(await redis.get('f0')).not.toBeNull();
  });

  it('forgets entries whose TTL has passed', async () => {
    await store('old', CALLER_BUDGET_BYTES, 'alice', now);

    const later = now + ttl * 1000 + 1;
    expect(await store('new', 1000, 'alice', later)).toEqual({ stored: true, evicted: 0 });
    expect(await used()).toBe(1000);
    expect(await used('bytes:alice')).toBe(1000);
  });

  it('skips a write that would need too many evictions without evicting anything', async () => {
    for (let i = 0; i < 300; i++) {
      await store(`s${i}`, 1000, 'alice', now + i);
    }
    await redis.hSet(meta, 'bytes:alice', String(CALLER_BUDGET_BYTES));

    expect(await store('big', 300_000, 'alice', now + 400)).toEqual({ stored: false, evicted: 0 });
    expect(await redis.zCard(`${index}:alice`)).toBe(300);
    expect(await redis.get('big')).toBeNull();
  });

  it("keeps a caller's own entries when the tier would then need too many evictions", async () => {
    await store('a', 1000, 'alice', now);
    for (let i = 0; i < 300; i++) {
      await store(`b${i}`, 1000, 'bob', now + 1 + i);
    }
    await redis.hSet(meta, {
      bytes: String(CACHE_BUDGET_BYTES),
      'bytes:alice': String(CALLER_BUDGET_BYTES),
    });

    expect(await store('big', 300_000, 'alice', now + 400)).toEqual({ stored: false, evicted: 0 });
    expect(await redis.get('a')).not.toBeNull();
    expect(await redis.zCard(index)).toBe(301);
  });

  it('keeps the earlier copy of a key when its replacement is skipped', async () => {
    await store('k', 1000, 'alice', now);
    for (let i = 0; i < 300; i++) {
      await store(`b${i}`, 1000, 'bob', now + 1 + i);
    }
    await redis.hSet(meta, 'bytes', String(CACHE_BUDGET_BYTES));

    expect(await store('k', 300_000, 'alice', now + 400)).toEqual({ stored: false, evicted: 0 });
    expect(await redis.get('k')).toBe(body('k', 1000));
  });

  it('skips caller-index members that now belong to someone else', async () => {
    await store('k', 1000, 'alice', now);
    await redis.del(meta);
    await store('k', 1000, 'bob', now + 1);
    await redis.hSet(meta, 'bytes:alice', String(CALLER_BUDGET_BYTES));

    expect(await store('m', 1000, 'alice', now + 2)).toEqual({ stored: true, evicted: 0 });
    expect(await redis.get('k')).toBe(body('k', 1000));
    expect(await redis.zRange(`${index}:alice`, 0, -1)).toEqual(['m']);
    expect(await used('bytes:bob')).toBe(1000);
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

  it('drops an index whose counts were lost instead of counting from zero', async () => {
    await store('a', 1000, 'alice');
    await redis.del(meta);

    await store('b', 1000, 'alice');

    expect(await redis.zRange(index, 0, -1)).toEqual(['b']);
    expect(await used()).toBe(1000);
  });

  it('counts a null caller against the tier only', async () => {
    await store('a', 1000, null);

    expect(await used()).toBe(1000);
    expect(await redis.hKeys(meta)).toEqual(['a', 'bytes']);
  });
});
