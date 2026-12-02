// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { createStorage } from 'unstorage';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

// The page-cache-rules plugin and vue-query's failed-render guard both rely on Nitro skipping no-store renders.
const nitroDir = dirname(
  createRequire(createRequire(import.meta.url).resolve('nuxt/package.json')).resolve(
    'nitropack/package.json',
  ),
);
const internal = join(nitroDir, 'dist/runtime/internal');
const storage = createStorage();

type Render = { body: string; cacheControl?: string; status?: number };
let next: Render;
let renders = 0;
let server: Server;
let baseUrl: string;

const get = (path: string) => fetch(`${baseUrl}${path}`).then((res) => res.text());
const storedKeys = () => storage.getKeys();

describe('nitro route cache contract', () => {
  beforeAll(async () => {
    vi.doMock(join(internal, 'storage.mjs'), () => ({ useStorage: () => storage }));
    vi.doMock(join(internal, 'app.mjs'), () => ({
      useNitroApp: () => ({ captureError: () => {}, localFetch: fetch }),
    }));
    const requireNitro = createRequire(join(nitroDir, 'package.json'));
    const h3 = await import(requireNitro.resolve('h3'));
    const { defineCachedEventHandler } = await import(join(internal, 'cache.mjs'));

    const handler = defineCachedEventHandler(
      h3.defineEventHandler((event: Parameters<typeof h3.setResponseHeader>[0]) => {
        renders++;
        if (next.status) h3.setResponseStatus(event, next.status);
        if (next.cacheControl) h3.setResponseHeader(event, 'cache-control', next.cacheControl);
        return next.body;
      }),
      { group: 'nitro/routes', maxAge: 60 },
    );
    server = createServer(h3.toNodeListener(h3.createApp().use(handler)));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://localhost:${(server.address() as { port: number }).port}`;
  });

  afterAll(() => server.close());

  beforeEach(async () => {
    await storage.clear();
    renders = 0;
  });

  it('never stores a render marked no-store, so every request renders', async () => {
    next = { body: 'degraded', cacheControl: 'no-store' };

    expect(await get('/collection/details/x')).toBe('degraded');
    expect(await get('/collection/details/x')).toBe('degraded');
    expect(renders).toBe(2);
    expect(await storedKeys()).toEqual([]);
  });

  it('stores and reuses a plain render', async () => {
    next = { body: 'good' };

    await get('/leaderboards');
    next = { body: 'changed' };

    expect(await get('/leaderboards')).toBe('good');
    expect(renders).toBe(1);
    expect(await storedKeys()).toHaveLength(1);
  });

  it('drops a stale page once its re-render answers no-store, so the next request renders', async () => {
    next = { body: 'public' };
    await get('/collection/details/x');

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 61_000 });
    next = { body: 'gone', status: 404, cacheControl: 'no-store' };
    // Stale-while-revalidate answers this request from the old entry and re-renders in the background.
    await get('/collection/details/x');
    await vi.waitFor(async () => expect(await storedKeys()).toEqual([]));
    vi.useRealTimers();

    expect(await get('/collection/details/x')).toBe('gone');
  });
});
