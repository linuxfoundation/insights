// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { createRouter, toRouteMatcher } from 'radix3';
import { describe, it, expect, vi, beforeAll } from 'vitest';

type RenderResponseHook = (
  response: { headers: Record<string, string>; statusCode?: number },
  ctx: { event: { path: string } },
) => void;

let hook: RenderResponseHook;
let effectiveRule: (path: string) => { cache?: unknown };

vi.stubGlobal('defineNitroPlugin', (plugin: (app: unknown) => void) => plugin);
mockNuxtImport('getRouteRules', () => (event: { path: string }) => effectiveRule(event.path));

const render = (path: string, statusCode?: number) => {
  const response = { headers: {} as Record<string, string>, statusCode };
  hook(response, { event: { path } });
  return response.headers['cache-control'];
};

describe('page cache rules plugin', () => {
  beforeAll(async () => {
    process.env.NUXT_APP_ENV = 'production';
    const { default: cachingConfig } = await import('../../setup/caching?env=page-cache-rules');
    const matcher = toRouteMatcher(createRouter({ routes: cachingConfig.routeRules }));
    effectiveRule = (path) => Object.assign({}, ...matcher.matchAll(path));

    const { default: plugin } = await import('./page-cache-rules');
    plugin({ hooks: { hook: (_: string, fn: RenderResponseHook) => (hook = fn) } });
  });

  it('marks renders of cache: false pages no-store so the renderer cache skips them', () => {
    for (const path of [
      '/collection',
      '/collection/details/some-collection',
      '/collection/details/some-collection/_payload.json',
      '/docs/api',
    ]) {
      expect(render(path), path).toBe('no-store');
    }
  });

  it('leaves cached pages to the renderer cache', () => {
    for (const path of ['/', '/leaderboards', '/project/kubernetes', '/company/google']) {
      expect(render(path), path).toBeUndefined();
    }
  });

  it('marks error renders no-store so Nitro drops the stale cached page', () => {
    expect(render('/company/blocked-org', 404)).toBe('no-store');
    expect(render('/project/removed', 500)).toBe('no-store');
  });
});
