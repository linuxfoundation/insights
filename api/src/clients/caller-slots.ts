// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createCallerSlots } from '@lfx-insights/tinybird-client';

export {
  AbandonedQueryError,
  CallerQueueFullError,
  CallerQueueTimeoutError,
} from '@lfx-insights/tinybird-client';

// Tinybird queries one LFID may have in the pod's shared queue at once, active or waiting.
export const CALLER_SLOTS = 2;
// How many more of a caller's queries may wait for one of its slots before the next is refused.
export const CALLER_QUEUE_LIMIT = 50;

// The wait is long enough for a 10-query request to drain two at a time behind the shared queue.
const slots = createCallerSlots({
  slots: CALLER_SLOTS,
  queueLimit: CALLER_QUEUE_LIMIT,
  waitMs: 30_000,
});

// Runs one Tinybird query in one of the caller's slots. Without a username (auth disabled) it runs
// at once, as before.
export const inCallerSlot = <T>(
  username: string | null | undefined,
  abandoned: () => boolean,
  run: () => Promise<T>,
): Promise<T> => slots.run(username, abandoned, run);

export const callerSlotsInUse = (username: string) => slots.inUse(username);
