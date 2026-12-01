// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { H3Event } from 'h3';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn((error) => error);
global.getQuery = vi.fn(() => ({ url: 'https://images.example.com/logo.png' }));
global.setHeader = vi.fn();

const MAX_BYTES = 5 * 1024 * 1024;
const CHUNK = new Uint8Array(64 * 1024);

let handler: (event: H3Event) => Promise<Buffer>;

beforeAll(async () => {
  handler = (await import('./image-proxy.get')).default as unknown as typeof handler;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function endlessBody() {
  const state = { bytesPulled: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      state.bytesPulled += CHUNK.byteLength;
      controller.enqueue(CHUNK);
    },
    cancel() {
      state.cancelled = true;
    },
  });
  return { body, state };
}

function imageResponse(body: BodyInit, headers: Record<string, string> = {}) {
  return new Response(body, { headers: { 'content-type': 'image/png', ...headers } });
}

describe('GET /api/image-proxy', () => {
  it('returns the image bytes when the body is under the limit', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => imageResponse(new Uint8Array([1, 2, 3]))),
    );

    const result = await handler({} as H3Event);

    expect(Buffer.isBuffer(result)).toBe(true);
    expect([...result]).toEqual([1, 2, 3]);
  });

  it.each(['image/png', 'image/svg+xml'])(
    'serves %s as a sandboxed download',
    async (contentType) => {
      vi.mocked(setHeader).mockClear();
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => imageResponse('<svg/>', { 'content-type': contentType })),
      );

      await handler({} as H3Event);

      const headers = Object.fromEntries(
        vi.mocked(setHeader).mock.calls.map(([, name, value]) => [name, value]),
      );
      expect(headers['Content-Type']).toBe(contentType);
      expect(headers['Content-Disposition']).toBe('attachment');
      expect(headers['Content-Security-Policy']).toBe("default-src 'none'; sandbox");
    },
  );

  it('rejects with 413 from content-length without reading the body', async () => {
    const { body, state } = endlessBody();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => imageResponse(body, { 'content-length': String(MAX_BYTES + 1) })),
    );

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 413 });
    expect(state.bytesPulled).toBeLessThanOrEqual(CHUNK.byteLength);
  });

  it('stops reading an endless body just past the limit and returns 413', async () => {
    const { body, state } = endlessBody();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => imageResponse(body)),
    );

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 413 });
    expect(state.cancelled).toBe(true);
    expect(state.bytesPulled).toBeLessThanOrEqual(MAX_BYTES + 2 * CHUNK.byteLength);
  });

  it('queues requests past the fetch ceiling and rejects once the queue is full', async () => {
    const pending: Array<(res: Response) => void> = [];
    const fetchMock = vi.fn((): Promise<Response> => {
      if (pending.length < 16) return new Promise((resolve) => pending.push(resolve));
      return Promise.resolve(imageResponse(new Uint8Array([1])));
    });
    vi.stubGlobal('fetch', fetchMock);
    vi.mocked(setHeader).mockClear();

    const accepted = Array.from({ length: 16 + 32 }, () => handler({} as H3Event));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(16));

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 503 });
    expect(setHeader).toHaveBeenCalledWith(expect.anything(), 'Retry-After', 1);
    expect(fetchMock).toHaveBeenCalledTimes(16);

    pending.forEach((resolve) => resolve(imageResponse(new Uint8Array([1]))));
    const results = await Promise.all(accepted);

    expect(results.every((r) => Buffer.isBuffer(r))).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(48);
    await expect(handler({} as H3Event)).resolves.toBeInstanceOf(Buffer);
  });
});
