// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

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

export interface CallerSlotsConfig {
  // Queries one caller may have in the pod's shared queue at once, active or waiting.
  slots: number;
  // How many more of a caller's queries may wait for one of its slots before the next is refused.
  queueLimit: number;
  waitMs: number;
}

export interface CallerSlots {
  run<T>(
    caller: string | null | undefined,
    abandoned: () => boolean,
    fn: () => Promise<T>,
  ): Promise<T>;
  inUse(caller: string): number;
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

export function createCallerSlots({ slots, queueLimit, waitMs }: CallerSlotsConfig): CallerSlots {
  const callers = new Map<string, Caller>();

  // Queries of a failed or disconnected request give their place back instead of waiting for a slot.
  function pruneAbandoned(caller: Caller): void {
    for (const waiter of caller.waiting.filter((entry) => entry.abandoned())) {
      waiter.drop();
    }
  }

  async function acquire(key: string, abandoned: () => boolean): Promise<Caller> {
    let caller = callers.get(key);
    if (!caller) {
      caller = { active: 0, waiting: [] };
      callers.set(key, caller);
    }
    if (caller.active < slots) {
      caller.active++;
      return caller;
    }
    pruneAbandoned(caller);
    if (caller.waiting.length >= queueLimit) {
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
      const timer = setTimeout(() => leave(new CallerQueueTimeoutError()), waitMs);
      waiting.push(entry);
    });
    return caller;
  }

  function release(key: string, caller: Caller): void {
    pruneAbandoned(caller);
    const next = caller.waiting.shift();
    if (next) {
      next.wake();
      return;
    }
    caller.active--;
    if (caller.active === 0) {
      callers.delete(key);
    }
  }

  return {
    // Without a caller key the query runs at once, unbounded.
    async run(key, abandoned, fn) {
      if (!key) {
        return fn();
      }
      const caller = await acquire(key, abandoned);
      try {
        if (abandoned()) {
          throw new AbandonedQueryError();
        }
        return await fn();
      } finally {
        release(key, caller);
      }
    },
    inUse: (key) => callers.get(key)?.active ?? 0,
  };
}
