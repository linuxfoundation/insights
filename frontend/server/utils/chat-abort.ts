// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';

export const CHAT_REQUEST_DEADLINE_MS = 120_000;

// Aborts when the client disconnects or the request runs past the deadline.
export function createChatAbortSignal(
  event: H3Event,
  deadlineMs = CHAT_REQUEST_DEADLINE_MS,
): AbortSignal {
  const controller = new AbortController();
  event.node.res.once('close', () => controller.abort(new Error('Client disconnected')));
  return AbortSignal.any([controller.signal, AbortSignal.timeout(deadlineMs)]);
}
