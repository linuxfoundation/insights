// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import jwt from 'jsonwebtoken';
import { createStorage } from 'unstorage';
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

import { projectListCacheOptions } from '~~/server/api/project/index';

import { assertCollectionVisible } from './collection-visibility';

// Pins why an owner's 200 for a private collection can never sit in a shared Nitro cache entry.
const OWNER = 'auth0|owner';
const PRIVATE_SLUG = 'owners-private-list';

// server/api/project/index.ts uses the Nitro auto-import globals.
await vi.hoisted(async () => {
  const { getQuery } = await import('h3');
  Object.assign(globalThis, { defineEventHandler: (handler: unknown) => handler, getQuery });
});
vi.mock('~~/server/data/tinybird/tinybird', () => ({ fetchFromTinybird: vi.fn() }));
vi.mock('./backchannel-logout', () => ({ isSessionRevoked: async () => false }));
vi.mock('~~/server/repo/communityCollection.repo', () => ({
  CommunityCollectionRepository: class {
    isVisibleBySlug = async (slug: string, ssoUserId: string | null) =>
      slug !== PRIVATE_SLUG || ssoUserId === OWNER;
  },
}));
mockNuxtImport('useRuntimeConfig', (original) => () => ({
  ...original(),
  auth0ClientSecret: 'test-secret',
}));
const SECRET = 'test-secret';
vi.stubGlobal('createError', (e: { statusCode: number }) => Object.assign(new Error('err'), e));

const nitroDir = dirname(
  createRequire(createRequire(import.meta.url).resolve('nuxt/package.json')).resolve(
    'nitropack/package.json',
  ),
);
const internal = join(nitroDir, 'dist/runtime/internal');
const storage = createStorage();
const ownerCookie = `insights_oidc_token=${jwt.sign({ sub: OWNER }, SECRET, { algorithm: 'HS256' })}`;

let servers: Server[] = [];
const urls: Record<'uncached' | 'leaderboard' | 'project', string> = {
  uncached: '',
  leaderboard: '',
  project: '',
};

const get = (base: string, path: string, cookie?: string) =>
  fetch(`${base}${path}`, { headers: cookie ? { cookie } : {} }).then((res) => res.status);

describe('collection visibility inside cached handlers', () => {
  beforeAll(async () => {
    vi.doMock(join(internal, 'storage.mjs'), () => ({ useStorage: () => storage }));
    vi.doMock(join(internal, 'app.mjs'), () => ({
      useNitroApp: () => ({ captureError: () => {}, localFetch: fetch }),
    }));
    const h3 = await import(createRequire(join(nitroDir, 'package.json')).resolve('h3'));
    const { defineCachedEventHandler } = await import(join(internal, 'cache.mjs'));
    process.env.NUXT_APP_ENV = 'production';
    const { default: caching } = await import('../../setup/caching?env=visibility');

    const handler = h3.defineEventHandler(async (event: never) => {
      const slug = h3.getQuery(event).collectionSlug as string | undefined;
      if (slug) await assertCollectionVisible(event, slug);
      return { ok: true };
    });
    const withPool = (inner: unknown) =>
      h3
        .createApp()
        .use(
          h3.defineEventHandler((event: { context: Record<string, unknown> }) => {
            event.context.cmDbPool = {};
          }),
        )
        .use(inner);

    const handlers = {
      uncached: handler,
      // Same wrapping Nitro applies for the /api/leaderboard route rule (runtime/internal/app.mjs).
      leaderboard: defineCachedEventHandler(handler, {
        group: 'nitro/routes',
        ...caching.routeRules['/api/leaderboard'].cache,
      }),
      // The options server/api/project/index.ts wraps itself with in production.
      project: defineCachedEventHandler(handler, projectListCacheOptions),
    };

    for (const [name, inner] of Object.entries(handlers)) {
      const server = createServer(h3.toNodeListener(withPool(inner)));
      await new Promise<void>((resolve) => server.listen(0, resolve));
      servers.push(server);
      urls[name as keyof typeof urls] =
        `http://localhost:${(server.address() as { port: number }).port}`;
    }
  });

  afterAll(() => {
    servers.forEach((server) => server.close());
    servers = [];
  });

  beforeEach(() => storage.clear());

  it('lets the owner see their private collection when nothing caches the handler', async () => {
    expect(await get(urls.uncached, `/?collectionSlug=${PRIVATE_SLUG}`, ownerCookie)).toBe(200);
    expect(await get(urls.uncached, `/?collectionSlug=${PRIVATE_SLUG}`)).toBe(404);
  });

  it('has no varies on the leaderboard route rule, so the cookie never reaches the handler', async () => {
    process.env.NUXT_APP_ENV = 'production';
    const { default: caching } = await import('../../setup/caching?env=visibility-varies');
    expect(caching.routeRules['/api/leaderboard'].cache.varies).toBeUndefined();
    expect(caching.routeRules['/api/leaderboard/**'].cache.varies).toBeUndefined();
  });

  it.each(['leaderboard', 'project'] as const)(
    'answers 404 to the owner of a private collection on the cached %s handler and stores nothing',
    async (name) => {
      const path = `/?collectionSlug=${PRIVATE_SLUG}`;

      expect(await get(urls[name], path, ownerCookie)).toBe(404);
      expect(await get(urls[name], path)).toBe(404);
      expect(await get(urls[name], path, ownerCookie)).toBe(404);
      expect(await storage.getKeys()).toEqual([]);
    },
  );

  it.each(['leaderboard', 'project'] as const)(
    'still caches a public collection on the %s handler',
    async (name) => {
      expect(await get(urls[name], '/?collectionSlug=public-list', ownerCookie)).toBe(200);
      expect(await storage.getKeys()).toHaveLength(1);
    },
  );
});
