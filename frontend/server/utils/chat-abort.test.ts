// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// @vitest-environment node
import { EventEmitter } from 'node:events';

import type { H3Event } from 'h3';
import { describe, it, expect } from 'vitest';

import { createChatAbortSignal } from './chat-abort';

function fakeEvent() {
  const res = new EventEmitter();
  return { res, event: { node: { res } } as unknown as H3Event };
}

describe('createChatAbortSignal', () => {
  it('stays open while the client is connected', () => {
    const { event } = fakeEvent();
    expect(createChatAbortSignal(event).aborted).toBe(false);
  });

  it('aborts when the client disconnects', () => {
    const { res, event } = fakeEvent();
    const signal = createChatAbortSignal(event);
    res.emit('close');
    expect(signal.aborted).toBe(true);
  });

  it('aborts at once when the client already disconnected', () => {
    const { res, event } = fakeEvent();
    Object.assign(res, { destroyed: true });
    expect(createChatAbortSignal(event).aborted).toBe(true);
  });

  it('aborts at the deadline', async () => {
    const { event } = fakeEvent();
    const signal = createChatAbortSignal(event, 10);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(signal.aborted).toBe(true);
    expect((signal.reason as Error).name).toBe('TimeoutError');
  });
});
