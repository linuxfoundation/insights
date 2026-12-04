// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';

import { createStorage } from 'unstorage';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ROUTE_QUERIES, type ReadQuery } from '~~/server/utils/route-cache-queries';

const nitroDir = path.dirname(
  createRequire(createRequire(import.meta.url).resolve('nuxt/package.json')).resolve(
    'nitropack/package.json',
  ),
);
const internal = path.join(nitroDir, 'dist/runtime/internal');
const storage = createStorage();

let server: Server;
let baseUrl: string;
const seen: unknown[] = [];

const get = (url: string) => fetch(`${baseUrl}${url}`);

describe('route cache query middleware with the real Nitro cache', () => {
  beforeAll(async () => {
    vi.doMock(path.join(internal, 'storage.mjs'), () => ({ useStorage: () => storage }));
    vi.doMock(path.join(internal, 'app.mjs'), () => ({
      useNitroApp: () => ({ captureError: () => {}, localFetch: fetch }),
    }));
    const h3 = await import(createRequire(path.join(nitroDir, 'package.json')).resolve('h3'));
    vi.stubGlobal('defineEventHandler', h3.defineEventHandler);
    vi.stubGlobal('getQuery', h3.getQuery);
    vi.stubGlobal('createError', h3.createError);
    const { defineCachedEventHandler } = await import(path.join(internal, 'cache.mjs'));
    const { default: middleware } = await import('./route-cache-query');

    const handler = defineCachedEventHandler(
      h3.defineEventHandler((event: Parameters<typeof h3.getQuery>[0]) => {
        const query = h3.getQuery(event);
        seen.push(query);
        return { query };
      }),
      { group: 'nitro/routes', maxAge: 60 },
    );
    const router = h3.createRouter();
    router.get('/api/search', handler);
    router.get('/api/leaderboard/:type', handler);
    router.get('/project/:slug', handler);
    const app = h3.createApp();
    app.use(middleware);
    app.use(router.handler);
    server = createServer(h3.toNodeListener(app));
    await new Promise<void>((resolve) => server.listen(0, resolve));
    baseUrl = `http://localhost:${(server.address() as { port: number }).port}`;
  });

  afterAll(() => server.close());

  beforeEach(async () => {
    await storage.clear();
    seen.length = 0;
  });

  it('stores one entry for requests that differ only in parameters the handler ignores', async () => {
    for (const url of [
      '/api/search?query=kube&junk=1',
      '/api/search?junk=2&query=kube',
      '/api/search/?query=kube&x=y',
      '/api/%73earch?query=kube',
    ]) {
      expect((await get(url)).status, url).toBe(200);
    }

    expect(await storage.getKeys()).toHaveLength(1);
    expect(seen).toHaveLength(1);
  });

  it('keys clamped page sizes together', async () => {
    await get('/api/leaderboard/stars?pageSize=100000');
    await get('/api/leaderboard/stars?pageSize=100&z=1');

    expect(await storage.getKeys()).toHaveLength(1);
  });

  it('rejects a repeated single-value parameter instead of caching it under another key', async () => {
    const res = await get('/api/search?query=kube&query=zzz');

    expect(res.status).toBe(400);
    expect(seen).toHaveLength(0);
    expect(await storage.getKeys()).toEqual([]);
  });

  it('keys page requests that differ only in campaign tracking params together', async () => {
    for (const url of [
      '/project/cncf',
      '/project/cncf?utm_source=email&_hsenc=a1',
      '/project/cncf?_hsenc=b2&utm_campaign=x&_hsmi=9',
      '/project/cncf?gclid=c3&fbclid=d4',
      '/project/cncf?mc_cid=e5&mc_eid=f6',
      '/project/cncf?__hstc=g7&__hssc=h8&__hsfp=i9&hsCtaTracking=j1',
      '/project/cncf?_gl=k2&_ga=l3&msclkid=m4&li_fat_id=n5',
      '/project/cncf?gbraid=o6&wbraid=p7&dclid=q8&ttclid=r9&twclid=s1&igshid=t2&yclid=u3',
    ]) {
      expect((await get(url)).status, url).toBe(200);
    }

    expect(await storage.getKeys()).toHaveLength(1);
    expect(seen).toHaveLength(1);
  });

  it('keeps page params other than tracking ones in the key', async () => {
    await get('/project/cncf?repos=a&_hsenc=a1');
    await get('/project/cncf?repos=b&_hsenc=a1');

    expect(await storage.getKeys()).toHaveLength(2);
  });

  it('keeps requests the handler answers differently apart', async () => {
    await get('/api/search?query=kube');
    await get('/api/search?query=linux');

    expect(await storage.getKeys()).toHaveLength(2);
  });
});

describe('canonicalQuery', () => {
  it('keys list values exactly as sent, since handlers tell repos= from repos=&repos= apart', async () => {
    const { canonicalQuery } = await import('./route-cache-query');
    const spec = { lists: ['repos'] };

    expect(canonicalQuery({ repos: '' }, spec)).not.toBe(canonicalQuery({ repos: ['', ''] }, spec));
    expect(canonicalQuery({ repos: 'a', junk: 'x' }, spec)).toBe('repos=a');
  });
});

describe('route cache query specs', () => {
  const apiDir = path.join(__dirname, '../api');
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((entry) => {
      const full = path.join(dir, entry);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });
  // Uncached or POST-only areas, which keep their raw keys.
  const uncached =
    /^(auth|badge|chat|collection|community|security|health|events|docs-readiness)\/|^image-proxy\.|^project\/(index|collections\.get)\.ts$|^repository\/|^project\/\[slug\]\/security\/vulnerabilities|^report\/(index|docs-url-correction)/;
  const queryReaders = [
    'getWidgetScope',
    'getBooleanQueryParam',
    'parsePaginationQuery',
    'parseLimitOffsetQuery',
    'parseCncfCountryFilter',
    'parseCappedInteger',
  ];

  const derive = (source: string): ReadQuery => {
    const keys = new Set([...source.matchAll(/query\??\.(\w+)/g)].map((m) => m[1]!));
    for (const m of source.matchAll(/getBooleanQueryParam\(query,\s*'(\w+)'/g)) keys.add(m[1]!);
    if (source.includes('getWidgetScope(query)')) {
      ['project', 'collectionSlug'].forEach((k) => keys.add(k));
    }
    if (source.includes('parseCncfCountryFilter(')) {
      ['countryCode', 'startDate', 'endDate'].forEach((k) => keys.add(k));
    }
    // getValidatedQuery reads the keys of its zod schema; a z.array member is a list.
    const schema = source.match(/querySchema = z\.object\(\{([\s\S]*?)\n\}\)/)?.[1] ?? '';
    const schemaLists = [...schema.matchAll(/^\s*(\w+): .*z\.array/gm)].map((m) => m[1]!);
    for (const m of schema.matchAll(/^\s*(\w+): /gm)) {
      if (!schemaLists.includes(m[1]!)) keys.add(m[1]!);
    }
    const lists = [
      ...schemaLists,
      ...new Set([...source.matchAll(/Array\.isArray\(query\??\.(\w+)\)/g)].map((m) => m[1]!)),
    ];
    const pg = source.match(
      /parsePaginationQuery\(query,\s*\{\s*defaultPageSize:\s*(\d+),\s*maxPageSize:\s*(\d+)/,
    );
    const lo = source.match(
      /parseLimitOffsetQuery\(query,\s*\{\s*defaultLimit:\s*(\d+),\s*maxLimit:\s*(\d+)/,
    );
    if (pg) ['page', 'pageSize'].forEach((k) => keys.delete(k));
    if (lo) ['limit', 'offset'].forEach((k) => keys.delete(k));
    lists.forEach((k) => keys.delete(k));
    return {
      ...(keys.size ? { keys: [...keys].sort() } : {}),
      ...(lists.length ? { lists: lists.sort() } : {}),
      ...(pg ? { pagination: [Number(pg[1]), Number(pg[2])] as [number, number] } : {}),
      ...(lo ? { limitOffset: [Number(lo[1]), Number(lo[2])] as [number, number] } : {}),
    };
  };

  it('match exactly what every route-cached GET handler reads', () => {
    const derived: Record<string, ReadQuery> = {};
    for (const file of walk(apiDir).filter((f) => f.endsWith('.ts') && !f.includes('.test.'))) {
      const rel = path.relative(apiDir, file);
      if (/\.(post|put|patch|delete)\.ts$/.test(rel) || uncached.test(rel)) continue;
      const source = readFileSync(file, 'utf-8');
      // Reads the derivation can't see would be left out of the key.
      expect(source, rel).not.toMatch(
        /const \{[^}]*\} = (getQuery|query)\b|getQuery\(event\)\.|query\[/,
      );
      if (source.includes('getValidatedQuery')) {
        expect(source, rel).toMatch(/getValidatedQuery\(event, querySchema\.parse\)/);
      }
      for (const m of source.matchAll(/(\w+)\(query[,)]/g)) {
        expect(queryReaders, `${rel} passes query to ${m[1]}`).toContain(m[1]);
      }
      const route =
        '/api/' +
        rel
          .replace(/(\.get)?\.ts$/, '')
          .replace(/(^|\/)index$/, '')
          .replace(/\[(\w+)\]/g, ':$1');
      derived[route] = derive(source);
    }

    expect(ROUTE_QUERIES).toEqual(derived);
  });
});
