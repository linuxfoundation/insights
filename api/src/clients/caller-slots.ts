// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// Tinybird queries one LFID may have in the pod's shared queue at once, active or waiting.
export const CALLER_SLOTS = 2;
// How many more of a caller's queries may wait for one of its slots before the next is refused.
export const CALLER_QUEUE_LIMIT = 50;
// Matches the shared queue's wait, so a caller's own backlog fails no faster than the pod's.
const CALLER_WAIT_MS = 10_000;

export class CallerQueueFullError extends Error {
  constructor() {
    super('Too many Tinybird queries waiting for this caller');
    this.name = 'CallerQueueFullError';
  }
}

export class CallerQueueTimeoutError extends Error {
  constructor() {
    super('Timed out waiting for a Tinybird slot for this caller');
    this.name = 'CallerQueueTimeoutError';
  }
}

// The request has already failed or its client has gone, so its waiting queries are dropped.
export class AbandonedQueryError extends Error {
  constructor() {
    super('Query dropped: its request already failed or disconnected');
    this.name = 'AbandonedQueryError';
  }
}

interface Caller {
  active: number;
  waiting: (() => void)[];
}

const callers = new Map<string, Caller>();

async function acquire(username: string): Promise<Caller> {
  let caller = callers.get(username);
  if (!caller) {
    caller = { active: 0, waiting: [] };
    callers.set(username, caller);
  }
  if (caller.active < CALLER_SLOTS) {
    caller.active++;
    return caller;
  }
  if (caller.waiting.length >= CALLER_QUEUE_LIMIT) {
    throw new CallerQueueFullError();
  }
  const waiting = caller.waiting;
  // A freed slot passes straight to the waiter, so `active` stays as it was.
  await new Promise<void>((resolve, reject) => {
    const entry = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      waiting.splice(waiting.indexOf(entry), 1);
      reject(new CallerQueueTimeoutError());
    }, CALLER_WAIT_MS);
    waiting.push(entry);
  });
  return caller;
}

function release(username: string, caller: Caller): void {
  const next = caller.waiting.shift();
  if (next) {
    next();
    return;
  }
  caller.active--;
  if (caller.active === 0) {
    callers.delete(username);
  }
}

// Runs one Tinybird query in one of the caller's slots. Without a username (auth disabled) it runs
// at once, as before.
export async function inCallerSlot<T>(
  username: string | null | undefined,
  abandoned: () => boolean,
  run: () => Promise<T>,
): Promise<T> {
  if (!username) {
    return run();
  }
  const caller = await acquire(username);
  try {
    if (abandoned()) {
      throw new AbandonedQueryError();
    }
    return await run();
  } finally {
    release(username, caller);
  }
}

export const callerSlotsInUse = (username: string) => callers.get(username)?.active ?? 0;
