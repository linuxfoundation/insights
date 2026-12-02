// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createRouter, toRouteMatcher } from 'radix3';
import { describe, test, expect, afterEach } from 'vitest';

const noCacheHeader = 'max-age=0, no-cache, no-store, must-revalidate, s-maxage=0';

describe('caching configuration', () => {
  const originalAppEnv = process.env.NUXT_APP_ENV;

  afterEach(() => {
    process.env.NUXT_APP_ENV = originalAppEnv;
  });

  // caching.ts reads process.env.NUXT_APP_ENV at module-eval time, so each test that needs a
  // specific env must set it before a fresh dynamic import (vi.resetModules keeps the cache
  // from serving a stale, already-evaluated config).
  const loadCachingConfig = async (appEnv: string) => {
    process.env.NUXT_APP_ENV = appEnv;
    const { default: cachingConfig } = await import(`./caching?env=${appEnv}`);
    return cachingConfig;
  };

  test('applies no-cache headers and disables cache for /api/security/** in production', async () => {
    const cachingConfig = await loadCachingConfig('production');
    const rule = cachingConfig.routeRules['/api/security/**'];

    // Regression test for DE-1044: this route used to be declared both here and in a separate
    // nitro.routeRules block. Nuxt/Nitro doesn't merge two rules for the same exact pattern —
    // the later one replaces the earlier wholesale — so `cache: false` was silently dropped,
    // the route fell through to the `/**` catch-all's redis cache, and Nitro's
    // cachedEventHandler wrapper stripped the POST request body before the handler ever saw it.
    expect(rule?.cache).toBe(false);
    expect(rule?.headers?.['cache-control']).toBe(noCacheHeader);
    expect(rule?.prerender).toBe(false);
  });

  test('keeps /api/image-proxy out of the redis route cache in production', async () => {
    const cachingConfig = await loadCachingConfig('production');

    expect(cachingConfig.routeRules['/api/image-proxy']?.cache).toBe(false);
  });

  test('applies no-cache headers to /api/auth/** so stale silent login hints are never reused', async () => {
    const cachingConfig = await loadCachingConfig('production');
    const rule = cachingConfig.routeRules['/api/auth/**'];

    expect(rule?.cache).toBe(false);
    expect(rule?.headers?.['cache-control']).toBe(noCacheHeader);
  });

  test('resolves no-cache rules for concrete project security paths through the radix3 matcher', async () => {
    const cachingConfig = await loadCachingConfig('production');
    const matcher = toRouteMatcher(createRouter({ routes: cachingConfig.routeRules }));
    const effectiveRule = (path: string) => Object.assign({}, ...matcher.matchAll(path));

    for (const route of [
      'vulnerabilities',
      'vulnerabilities-summary',
      'vulnerabilities-by-severity',
      'vulnerabilities-by-ecosystem',
    ]) {
      // Nitro decides the cache wrapper from the handler route with params replaced by `_`.
      expect(effectiveRule(`/api/project/_/security/${route}`).cache, route).toBe(false);
      const requestRule = effectiveRule(`/api/project/kubernetes/security/${route}`);
      expect(requestRule.cache, route).toBe(false);
      expect(requestRule.headers?.['cache-control'], route).toBe(noCacheHeader);
    }
    expect(effectiveRule('/api/project/_/insights').cache).not.toBe(false);
    // The public assessment route keeps the default cache.
    expect(effectiveRule('/api/project/_/security/assessment').cache).not.toBe(false);
  });

  test('every route jwt-auth gates is excluded from the redis cache', async () => {
    const { readdirSync, statSync } = await import('node:fs');
    const path = await import('node:path');
    const { isProtectedApiPath } = await import('../server/utils/protected-routes');
    const cachingConfig = await loadCachingConfig('production');
    const matcher = toRouteMatcher(createRouter({ routes: cachingConfig.routeRules }));
    const effectiveRule = (route: string) => Object.assign({}, ...matcher.matchAll(route));

    const apiDir = path.join(__dirname, '../server/api');
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((entry) => {
        const full = path.join(dir, entry);
        return statSync(full).isDirectory() ? walk(full) : [full];
      });
    const routes = walk(apiDir)
      .filter((file) => file.endsWith('.ts') && !file.includes('.test.'))
      .map(
        (file) =>
          '/api/' +
          path
            .relative(apiDir, file)
            .replace(/(\.(get|post|put|patch|delete))?\.ts$/, '')
            .replace(/(^|\/)index$/, '')
            .replace(/\[\.\.\.\w+\]/g, '**')
            .replace(/\[(\w+)\]/g, ':$1'),
      )
      .map((route) => route.replace(/\/$/, ''));

    const gated = routes.filter((route) => isProtectedApiPath(route.replace(/:\w+/g, 'k8s')));
    expect(gated.length).toBeGreaterThan(10);

    for (const route of gated) {
      expect(effectiveRule(route.replace(/:\w+|\*\*/g, '_')).cache, route).toBe(false);
      const requestRule = effectiveRule(route.replace(/:\w+/g, 'k8s').replace(/\*\*/g, 'x'));
      expect(requestRule.cache, route).toBe(false);
    }
  });

  test('nitro route rules do not break sibling /api/project/[slug]/** API routes', async () => {
    // A single-segment `*` in a routeRules pattern collides with the `:slug` param node that
    // Nitro's file-based API routes register in its radix3 router, corrupting lookup for every
    // other route under /api/project/:slug/** (health-score, insights, etc. all return 404 even
    // though the route files exist and are registered).
    const cachingConfig = await loadCachingConfig('production');
    const router = createRouter();
    router.insert('/api/project/:slug', { name: 'index' });
    router.insert('/api/project/:slug/overview/health-score', { name: 'health-score' });
    router.insert('/api/project/:slug/security/assessment', { name: 'assessment' });

    Object.keys(cachingConfig.routeRules).forEach((pattern) => {
      router.insert(pattern, { name: `rule:${pattern}` });
    });

    expect(router.lookup('/api/project/k8s')).toMatchObject({ name: 'index' });
    expect(router.lookup('/api/project/k8s/overview/health-score')).toMatchObject({
      name: 'health-score',
    });
    expect(router.lookup('/api/project/k8s/security/assessment')).toMatchObject({
      name: 'assessment',
    });
  });

  test('does not apply redis caching to other /api/** routes with their own no-cache rule', async () => {
    const cachingConfig = await loadCachingConfig('production');
    const nitroRules = cachingConfig.routeRules;

    expect(nitroRules['/api/collection']?.cache).toBe(false);
    expect(nitroRules['/api/community/**']?.cache).toBe(false);
  });

  // Likes invalidate nothing, so every route that shows a like count must stay uncached.
  test('never caches collection routes, which show like counts', async () => {
    const { routeRules } = await loadCachingConfig('production');

    for (const route of [
      '/api/collection',
      '/api/collection/**',
      '/collection',
      '/collection/**',
    ]) {
      expect(routeRules[route]?.cache).toBe(false);
    }
  });

  test('disables prerender for all /api/** routes regardless of environment', async () => {
    const prod = await loadCachingConfig('production');
    expect(prod.routeRules['/api/**']?.prerender).toBe(false);

    const dev = await loadCachingConfig('development');
    expect(dev.routeRules['/api/**']?.prerender).toBe(false);
    expect(dev.routeRules['/api/**']?.cache).toBeUndefined();
  });

  test('company page routes disable stale-while-revalidate in production only', async () => {
    const prod = await loadCachingConfig('production');
    expect(prod.routeRules['/company/**']?.cache).toEqual({
      maxAge: 86400,
      base: 'redis',
      swr: false,
    });
    expect(prod.routeRules['/api/organization-page/**']?.cache).toEqual({
      maxAge: 3600,
      base: 'redis',
      swr: false,
    });

    const dev = await loadCachingConfig('development');
    expect(dev.routeRules['/company/**']).toBeUndefined();
    expect(dev.routeRules['/api/organization-page/**']).toBeUndefined();
  });

  test('never caches the login-gated API docs, even under the catch-all redis rule', async () => {
    const cachingConfig = await loadCachingConfig('production');
    const matcher = toRouteMatcher(createRouter({ routes: cachingConfig.routeRules }));
    // Nitro merges every matching rule with the most specific one winning (see nitro getRouteRules).
    const effectiveRule = (path: string) => Object.assign({}, ...matcher.matchAll(path));

    for (const path of [
      '/docs/api',
      '/docs/api/',
      '/docs/api/reference',
      '/docs/api/assets/app.js',
    ]) {
      expect(effectiveRule(path).cache, path).toBe(false);
    }
    expect(effectiveRule('/docs/introduction/what-is-insights/').cache).not.toBe(false);
  });

  test('never caches the docs URL correction POST under the /api/** redis rule', async () => {
    const cachingConfig = await loadCachingConfig('production');
    const matcher = toRouteMatcher(createRouter({ routes: cachingConfig.routeRules }));
    const effectiveRule = (path: string) => Object.assign({}, ...matcher.matchAll(path));

    expect(effectiveRule('/api/report/docs-url-correction').cache).toBe(false);
  });

  test('the SSR renderer cache has no stale-while-revalidate, and API routes keep theirs', async () => {
    const cachingConfig = await loadCachingConfig('production');
    const matcher = toRouteMatcher(createRouter({ routes: cachingConfig.routeRules }));
    // Nitro deep-merges matching rules with defu, the most specific rule winning.
    const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
    const merge = (high: Record<string, unknown>, low: Record<string, unknown>) => {
      const out = { ...low };
      for (const [key, value] of Object.entries(high)) {
        out[key] = isObject(value) && isObject(low[key]) ? merge(value, low[key]) : value;
      }
      return out;
    };
    const effectiveRule = (path: string) =>
      matcher.matchAll(path).reduce((low, high) => merge(high, low), {}) as {
        cache?: { swr?: boolean } | false;
      };

    // Nitro registers the renderer at `/**` and picks its cache from that route as `/_`.
    expect(effectiveRule('/_').cache).toMatchObject({ swr: false });
    for (const path of ['/api/search', '/api/project/_/insights', '/api/report/cncf/_']) {
      expect(effectiveRule(path).cache, path).toMatchObject({ swr: true });
    }
    expect(effectiveRule('/api/leaderboard').cache).toMatchObject({ swr: false });
  });

  test('every route rule pattern is declared exactly once', async () => {
    // Guards against reintroducing the DE-1044 bug: a pattern split across two config sources
    // (or duplicated within this one) has its rule silently replaced instead of merged.
    const path = await import('node:path');
    const source = await import('node:fs/promises').then((fs) =>
      fs.readFile(path.join(__dirname, 'caching.ts'), 'utf-8'),
    );
    const patternKeys = [...source.matchAll(/^\s*'([^']+)':\s*\{/gm)].map((m) => m[1]);
    const duplicates = patternKeys.filter((key, i) => patternKeys.indexOf(key) !== i);

    expect(duplicates).toEqual([]);
  });
});
