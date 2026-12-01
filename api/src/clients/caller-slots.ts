// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// Tinybird queries one LFID may have in the pod's shared queue at once, active or waiting.
export const CALLER_SLOTS = 2;
// How many more of a caller's queries may wait for one of its slots before the next is refused.
export const CALLER_QUEUE_LIMIT = 50;
// Long enough for a 10-query request to drain two at a time behind the shared queue's own wait.
const CALLER_WAIT_MS = 30_000;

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

interface Waiter {
  wake: () => void;
  drop: () => void;
  abandoned: () => boolean;
}

interface Caller {
  active: number;
  waiting: Waiter[];
}

const callers = new Map<string, Caller>();

// Queries of a failed or disconnected request give their place back instead of waiting for a slot.
function pruneAbandoned(caller: Caller): void {
  for (const waiter of caller.waiting.filter((entry) => entry.abandoned())) {
    waiter.drop();
  }
}

async function acquire(username: string, abandoned: () => boolean): Promise<Caller> {
  let caller = callers.get(username);
  if (!caller) {
    caller = { active: 0, waiting: [] };
    callers.set(username, caller);
  }
  if (caller.active < CALLER_SLOTS) {
    caller.active++;
    return caller;
  }
  pruneAbandoned(caller);
  if (caller.waiting.length >= CALLER_QUEUE_LIMIT) {
    throw new CallerQueueFullError();
  }
  const waiting = caller.waiting;
  // A freed slot passes straight to the waiter, so `active` stays as it was.
  await new Promise<void>((resolve, reject) => {
    const leave = (err: Error) => {
      clearTimeout(timer);
      waiting.splice(waiting.indexOf(entry), 1);
      reject(err);
    };
    const entry: Waiter = {
      wake: () => {
        clearTimeout(timer);
        resolve();
      },
      drop: () => leave(new AbandonedQueryError()),
      abandoned,
    };
    const timer = setTimeout(() => leave(new CallerQueueTimeoutError()), CALLER_WAIT_MS);
    waiting.push(entry);
  });
  return caller;
}

function release(username: string, caller: Caller): void {
  pruneAbandoned(caller);
  const next = caller.waiting.shift();
  if (next) {
    next.wake();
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
  const caller = await acquire(username, abandoned);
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
