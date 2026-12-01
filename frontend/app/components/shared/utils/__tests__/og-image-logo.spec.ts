// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { registerEndpoint } from '@nuxt/test-utils/runtime';
import { describe, expect, it, vi } from 'vitest';

import { fetchOgImageLogo } from '../og-image-logo';

const proxy = vi.fn();
registerEndpoint('/api/image-proxy', (event) => proxy(event));

const reply = (
  event: { node: { res: { setHeader: (k: string, v: string) => void; statusCode: number } } },
  status: number,
  type: string,
  body: Buffer,
) => {
  event.node.res.statusCode = status;
  event.node.res.setHeader('content-type', type);
  return body;
};

describe('fetchOgImageLogo', () => {
  it('inlines the proxied image as a data URI', async () => {
    proxy.mockImplementationOnce((event) => reply(event, 200, 'image/png', Buffer.from([1, 2, 3])));

    expect(await fetchOgImageLogo('https://cdn.example.org/logo.png')).toBe(
      'data:image/png;base64,AQID',
    );
    expect(proxy.mock.calls[0]![0].path).toMatch(
      /\/api\/image-proxy\?url=https%3A%2F%2Fcdn\.example\.org%2Flogo\.png$/,
    );
  });

  it('returns an empty string when the proxy refuses or the body is not an image', async () => {
    proxy.mockImplementationOnce((event) =>
      reply(event, 400, 'application/json', Buffer.from('{}')),
    );
    expect(await fetchOgImageLogo('http://internal.svc/logo.png')).toBe('');

    proxy.mockImplementationOnce((event) => reply(event, 200, 'text/html', Buffer.from('<p>')));
    expect(await fetchOgImageLogo('https://cdn.example.org/logo.png')).toBe('');
  });

  it('never fetches non-http(s) values', async () => {
    proxy.mockClear();
    expect(await fetchOgImageLogo('file:///etc/passwd')).toBe('');
    expect(proxy).not.toHaveBeenCalled();
  });
});
