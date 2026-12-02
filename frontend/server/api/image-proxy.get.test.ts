// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { H3Event } from 'h3';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getClientIp } from '../utils/rate-limiter';

global.defineEventHandler = vi.fn((handler) => handler);
global.createError = vi.fn((error) => error);
global.getQuery = vi.fn();
global.setHeader = vi.fn();

// The test server sits on a loopback port, so let *.test names through the host policy.
vi.mock('../utils/image-proxy-hosts', async (importOriginal) => {
  const real = await importOriginal<typeof import('../utils/image-proxy-hosts')>();
  return {
    isAllowedImageUrl: (url: URL) => url.hostname.endsWith('.test') || real.isAllowedImageUrl(url),
  };
});

vi.mock('../utils/rate-limiter', () => ({ getClientIp: vi.fn(() => 'unknown') }));

// The test server listens on loopback, which the real lookup refuses; map test names instead.
vi.mock('../utils/public-address', async (importOriginal) => {
  const real = await importOriginal<typeof import('../utils/public-address')>();
  return {
    ...real,
    publicOnlyLookup: (
      hostname: string,
      options: { all?: boolean },
      callback: (err: Error | null, address: unknown, family?: number) => void,
    ) => {
      if (hostname === 'missing.test') {
        return callback(
          Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }),
          '',
        );
      }
      if (hostname !== 'images.test') return callback(new real.BlockedAddressError(hostname), '');
      if (options.all) return callback(null, [{ address: '127.0.0.1', family: 4 }]);
      return callback(null, '127.0.0.1', 4);
    },
  };
});

const MAX_BYTES = 5 * 1024 * 1024;
const UPSTREAM_FAILED = { statusCode: 502, statusMessage: 'Upstream fetch failed' };
const CHUNK = Buffer.alloc(64 * 1024);

type Route = (req: IncomingMessage, res: ServerResponse) => void;

let handler: (event: H3Event) => Promise<Buffer>;
let server: Server;
let port: number;
let route: Route;
let requests: string[];

beforeAll(async () => {
  handler = (await import('./image-proxy.get')).default as unknown as typeof handler;
  server = createServer((req, res) => {
    requests.push(req.url ?? '');
    route(req, res);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  requests = [];
  vi.mocked(setHeader).mockClear();
  vi.mocked(getClientIp).mockReturnValue('unknown');
  proxy(`http://images.test:${port}/logo.png`);
});

function proxy(url: string) {
  vi.mocked(getQuery).mockReturnValue({ url });
}

function image(body: Buffer | string, headers: Record<string, string> = {}): Route {
  return (_req, res) => {
    res.writeHead(200, { 'content-type': 'image/png', ...headers });
    res.end(body);
  };
}

function redirectTo(location: string): Route {
  return (_req, res) => {
    res.writeHead(302, { location });
    res.end();
  };
}

describe('GET /api/image-proxy', () => {
  it('returns the image bytes when the body is under the limit', async () => {
    route = image(Buffer.from([1, 2, 3]));

    const result = await handler({} as H3Event);

    expect(Buffer.isBuffer(result)).toBe(true);
    expect([...result]).toEqual([1, 2, 3]);
  });

  it.each(['image/png', 'image/svg+xml'])(
    'serves %s as a sandboxed download',
    async (contentType) => {
      route = image('<svg/>', { 'content-type': contentType });

      await handler({} as H3Event);

      const headers = Object.fromEntries(
        vi.mocked(setHeader).mock.calls.map(([, name, value]) => [name, value]),
      );
      expect(headers['Content-Type']).toBe(contentType);
      expect(headers['Content-Disposition']).toBe('attachment');
      expect(headers['Content-Security-Policy']).toBe("default-src 'none'; sandbox");
    },
  );

  it('rejects from content-length without waiting for the body', async () => {
    route = (_req, res) => {
      res.writeHead(200, { 'content-type': 'image/png', 'content-length': String(MAX_BYTES + 1) });
      res.write(CHUNK);
    };

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 502 });
  });

  it('stops reading an endless body just past the limit and fails', async () => {
    const state = { bytesSent: 0, closed: false };
    route = (_req, res) => {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.on('close', () => (state.closed = true));
      const pump = () => {
        while (!state.closed && res.write(CHUNK)) state.bytesSent += CHUNK.byteLength;
      };
      res.on('drain', pump);
      pump();
    };

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 502 });
    await vi.waitFor(() => expect(state.closed).toBe(true));
    expect(state.bytesSent).toBeLessThan(2 * MAX_BYTES);
  });

  it('queues requests past the fetch ceiling and rejects once the queue is full', async () => {
    const held: ServerResponse[] = [];
    route = (_req, res) => {
      if (held.length < 16) held.push(res);
      else image(Buffer.from([1]))(_req, res);
    };

    const accepted = Array.from({ length: 16 + 32 }, () => handler({} as H3Event));
    await vi.waitFor(() => expect(requests).toHaveLength(16));

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 503 });
    expect(setHeader).toHaveBeenCalledWith(expect.anything(), 'Retry-After', 1);
    expect(requests).toHaveLength(16);

    held.forEach((res) => image(Buffer.from([1]))({} as IncomingMessage, res));
    const results = await Promise.all(accepted);

    expect(results.every((r) => Buffer.isBuffer(r))).toBe(true);
    expect(requests).toHaveLength(48);
  });

  it.each(['127.0.0.1', '[::1]', '[::ffff:127.0.0.1]', '[::ffff:7f00:1]', '0x7f000001'])(
    'refuses the literal %s without connecting',
    async (host) => {
      route = image(Buffer.from([1]));
      proxy(`http://${host}:${port}/logo.png`);

      await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 400 });
      expect(requests).toEqual([]);
    },
  );

  it('refuses a name that resolves to a non-public address', async () => {
    proxy('http://redis-svc.test/');

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 502 });
  });

  it.each([
    ['a loopback literal', (p: number) => `http://127.0.0.1:${p}/secret`],
    ['an IPv4-mapped literal', () => 'http://[::ffff:169.254.169.254]/latest'],
    ['a name that resolves inward', () => 'http://redis-svc.test/'],
    ['a host outside the allow-list', () => 'https://example.com/logo.png'],
    ['our own origin', () => 'https://insights.linuxfoundation.org/api/image-proxy?url=x'],
    ['a non-default port', () => 'https://avatars.githubusercontent.com:8080/u/1'],
  ])('refuses a redirect to %s', async (_name, target) => {
    route = redirectTo(target(port));

    await expect(handler({} as H3Event)).rejects.toMatchObject(UPSTREAM_FAILED);
    expect(requests).toEqual(['/logo.png']);
  });

  it('follows a redirect between public hosts', async () => {
    route = (req, res) =>
      req.url === '/final.png'
        ? image(Buffer.from([7]))(req, res)
        : redirectTo(`http://images.test:${port}/final.png`)(req, res);

    const result = await handler({} as H3Event);

    expect([...result]).toEqual([7]);
    expect(requests).toEqual(['/logo.png', '/final.png']);
  });

  it('gives up after three redirects', async () => {
    route = (req, res) => redirectTo(`/hop${requests.length}`)(req, res);

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 502 });
    expect(requests).toHaveLength(4);
  });

  it.each([
    ['a host outside the allow-list', 'https://example.com/logo.png'],
    ['a non-default port', 'https://avatars.githubusercontent.com:8443/u/1'],
    ['userinfo', 'https://a:b@avatars.githubusercontent.com/u/1'],
  ])('refuses %s without connecting', async (_name, url) => {
    proxy(url);

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 400 });
    expect(requests).toEqual([]);
  });

  it('answers the same for an inward name, a missing name and a non-image', async () => {
    route = (_req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html/>');
    };
    const outcomes = [];
    for (const url of [
      'http://redis-svc.test/',
      'http://missing.test/',
      `http://images.test:${port}/page`,
    ]) {
      proxy(url);
      outcomes.push(await handler({} as H3Event).catch((err) => err));
    }

    expect(outcomes[0]).toMatchObject(UPSTREAM_FAILED);
    outcomes.forEach((err) => expect(err).toEqual(outcomes[0]));
  });

  it('queues a burst from one client so every image loads', async () => {
    route = image(Buffer.from([3]));
    vi.mocked(getClientIp).mockReturnValue('203.0.113.9');

    const results = await Promise.all(Array.from({ length: 8 }, () => handler({} as H3Event)));

    expect(results.every((r) => Buffer.isBuffer(r))).toBe(true);
  });

  it('limits one client to a share of the pool without blocking another', async () => {
    const held: ServerResponse[] = [];
    route = (req, res) => {
      if (req.url === '/slow.png') held.push(res);
      else image(Buffer.from([2]))(req, res);
    };
    vi.mocked(getClientIp).mockReturnValue('203.0.113.9');
    proxy(`http://images.test:${port}/slow.png`);
    const slow = Array.from({ length: 4 + 12 }, () => handler({} as H3Event));
    await vi.waitFor(() => expect(held).toHaveLength(4));

    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 503 });
    expect(held).toHaveLength(4);

    vi.mocked(getClientIp).mockReturnValue('198.51.100.7');
    proxy(`http://images.test:${port}/fast.png`);
    expect([...(await handler({} as H3Event))]).toEqual([2]);

    route = image(Buffer.from([1]));
    held.forEach((res) => image(Buffer.from([1]))({} as IncomingMessage, res));
    const results = await Promise.all(slow);
    expect(results.every((r) => Buffer.isBuffer(r))).toBe(true);
  });

  it('counts every address in one IPv6 /64 as one client', async () => {
    const held: ServerResponse[] = [];
    route = (_req, res) => held.push(res);
    const pending = Array.from({ length: 4 + 12 }, (_, i) => {
      vi.mocked(getClientIp).mockReturnValue(`2001:db8:1:2::${i + 1}`);
      return handler({} as H3Event);
    });
    await vi.waitFor(() => expect(held).toHaveLength(4));

    vi.mocked(getClientIp).mockReturnValue('2001:db8:1:2:ffff::9');
    await expect(handler({} as H3Event)).rejects.toMatchObject({ statusCode: 503 });

    route = image(Buffer.from([1]));
    held.forEach((res) => image(Buffer.from([1]))({} as IncomingMessage, res));
    await Promise.all(pending);
  });
});
