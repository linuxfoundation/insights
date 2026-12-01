// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AbandonedQueryError,
  CALLER_QUEUE_LIMIT,
  CALLER_SLOTS,
  CallerQueueFullError,
  CallerQueueTimeoutError,
  callerSlotsInUse,
  inCallerSlot,
} from '../src/clients/caller-slots.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const never = () => false;
const flush = () => new Promise((done) => setImmediate(done));

describe('per-caller Tinybird slots', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs at most CALLER_SLOTS of one caller at once, in order', async () => {
    const gates = Array.from({ length: 6 }, deferred);
    const started: number[] = [];
    const done = gates.map((gate, i) =>
      inCallerSlot('heavy', never, async () => {
        started.push(i);
        await gate.promise;
        return i;
      }),
    );
    await flush();
    expect(started).toEqual([0, 1]);
    expect(callerSlotsInUse('heavy')).toBe(CALLER_SLOTS);

    gates[0]!.resolve();
    await flush();
    expect(started).toEqual([0, 1, 2]);

    gates.forEach((gate) => gate.resolve());
    expect(await Promise.all(done)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(callerSlotsInUse('heavy')).toBe(0);
  });

  it("leaves other callers' queries free to run while one caller is saturated", async () => {
    const hold = deferred();
    const heavy = Array.from({ length: 10 }, () =>
      inCallerSlot('heavy', never, () => hold.promise),
    );
    const other = vi.fn(async () => 'ok');

    expect(await inCallerSlot('other', never, other)).toBe('ok');
    expect(other).toHaveBeenCalledOnce();

    hold.resolve();
    await Promise.all(heavy);
  });

  it('refuses a caller whose own backlog is full', async () => {
    const hold = deferred();
    const queued = Array.from({ length: CALLER_SLOTS + CALLER_QUEUE_LIMIT }, () =>
      inCallerSlot('flood', never, () => hold.promise),
    );

    await expect(inCallerSlot('flood', never, async () => 1)).rejects.toBeInstanceOf(
      CallerQueueFullError,
    );

    hold.resolve();
    await Promise.all(queued);
  });

  it('times out a query that waits too long for its caller', async () => {
    vi.useFakeTimers();
    const hold = deferred();
    const running = Array.from({ length: CALLER_SLOTS }, () =>
      inCallerSlot('slow', never, () => hold.promise),
    );
    const waiting = inCallerSlot('slow', never, async () => 1);
    const rejected = expect(waiting).rejects.toBeInstanceOf(CallerQueueTimeoutError);

    await vi.advanceTimersByTimeAsync(30_000);
    await rejected;

    hold.resolve();
    await Promise.all(running);
    expect(callerSlotsInUse('slow')).toBe(0);
  });

  it('drops waiting queries of a request that has failed or disconnected', async () => {
    const hold = deferred();
    let gone = false;
    const run = vi.fn(() => hold.promise);
    const first = Array.from({ length: CALLER_SLOTS }, () => inCallerSlot('quit', () => gone, run));
    const later = inCallerSlot('quit', () => gone, run);
    await flush();

    gone = true;
    hold.resolve();
    await Promise.all(first);

    await expect(later).rejects.toBeInstanceOf(AbandonedQueryError);
    expect(run).toHaveBeenCalledTimes(CALLER_SLOTS);
    expect(callerSlotsInUse('quit')).toBe(0);
  });

  it("gives a failed request's waiting places back to its caller", async () => {
    const hold = deferred();
    let gone = false;
    const running = Array.from({ length: CALLER_SLOTS }, () =>
      inCallerSlot('retry', never, () => hold.promise),
    );
    const stale = Array.from({ length: CALLER_QUEUE_LIMIT }, () =>
      inCallerSlot(
        'retry',
        () => gone,
        async () => 0,
      ),
    );
    const dropped = Promise.allSettled(stale);
    await flush();

    gone = true;
    const next = inCallerSlot('retry', never, async () => 'next');

    expect((await dropped).every((result) => result.status === 'rejected')).toBe(true);
    hold.resolve();
    await Promise.all(running);
    expect(await next).toBe('next');
  });

  it('runs at once without a username, as with auth disabled', async () => {
    expect(await inCallerSlot(null, never, async () => 'ok')).toBe('ok');
  });
});
