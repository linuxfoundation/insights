// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import { beforeAll, describe, expect, it, vi } from 'vitest';

global.defineEventHandler = vi.fn((handler) => handler) as never;

let handler: (event: H3Event) => void;

beforeAll(async () => {
  handler = (await import('./route-cache-query')).default as never;
});

type FakeEvent = {
  method: string;
  path: string;
  _path?: string;
  node: { req: Record<string, string> };
};

const canonical = (url: string, method = 'GET') => {
  const event: FakeEvent = { method, path: url, node: { req: { url, originalUrl: url } } };
  handler(event as unknown as H3Event);
  expect(event.node.req.originalUrl).toBe(event.node.req.url);
  return event.node.req.url;
};

describe('route cache query middleware', () => {
  it('drops query parameters a handler never reads', () => {
    expect(canonical('/api/seo/sitemap/projects?junk=1&x=2')).toBe('/api/seo/sitemap/projects');
    expect(canonical('/api/search?query=kube&cachebust=123')).toBe('/api/search?query=kube');
  });

  it('gives reordered and repeated parameters one key', () => {
    const a = canonical('/api/category?type=horizontal&search=ai&search=ml');
    const b = canonical('/api/category?search=ai&type=horizontal');
    expect(a).toBe(b);
  });

  it('keeps list parameters, without duplicates', () => {
    expect(canonical('/api/organization/metrics?slugs=b&slugs=a&slugs=b')).toBe(
      '/api/organization/metrics?slugs=b&slugs=a',
    );
  });

  it('maps out-of-range page sizes to the capped value', () => {
    expect(canonical('/api/leaderboard/stars?pageSize=100000&page=-4')).toBe(
      canonical('/api/leaderboard/stars?pageSize=100&page=0'),
    );
  });

  it('keeps a parameter whose presence the handler checks', () => {
    expect(canonical('/api/ossindex/collections?categorySlug=ai')).toBe(
      '/api/ossindex/collections?categorySlug=ai',
    );
    expect(canonical('/api/ossindex/collections?categorySlug=ai&page=1')).toBe(
      '/api/ossindex/collections?categorySlug=ai&page=1',
    );
  });

  it('keeps only the slug path for company page routes', () => {
    expect(canonical('/api/organization-page/google/kpis?a=1')).toBe(
      '/api/organization-page/google/kpis',
    );
    expect(canonical('/api/organization-page/google/projects?offset=20&z=1')).toBe(
      '/api/organization-page/google/projects?offset=20',
    );
  });

  it('leaves other routes and methods untouched', () => {
    expect(canonical('/api/project?search=a&junk=1')).toBe('/api/project?search=a&junk=1');
    expect(canonical('/api/search?query=a&junk=1', 'POST')).toBe('/api/search?query=a&junk=1');
  });

  it('allows every query parameter the covered handlers read', async () => {
    const { readdirSync, readFileSync, statSync } = await import('node:fs');
    const path = await import('node:path');
    const { ROUTES } = await import('./route-cache-query');
    const apiDir = path.join(__dirname, '../api');
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((entry) => {
        const full = path.join(dir, entry);
        return statSync(full).isDirectory() ? walk(full) : [full];
      });
    const helperKeys: Record<string, string[]> = {
      parsePaginationQuery: ['page', 'pageSize'],
      parseCncfCountryFilter: ['countryCode', 'startDate', 'endDate'],
    };

    let covered = 0;
    for (const file of walk(apiDir).filter((f) => f.endsWith('.ts') && !f.includes('.test.'))) {
      const route =
        '/api/' +
        path
          .relative(apiDir, file)
          .replace(/(\.get)?\.ts$/, '')
          .replace(/(^|\/)index$/, '')
          .replace(/\[\w+\]/g, 'x');
      const spec = ROUTES.find(([pattern]) => pattern.test(route))?.[1];
      if (!spec) continue;
      covered++;

      const source = readFileSync(file, 'utf-8');
      const read = [
        ...[...source.matchAll(/query\??\.(\w+)/g)].map((m) => m[1]!),
        ...Object.entries(helperKeys).flatMap(([fn, keys]) => (source.includes(fn) ? keys : [])),
      ];
      const allowed = [
        ...(spec.keys ?? []),
        ...(spec.lists ?? []),
        ...(spec.pagination ? ['page', 'pageSize'] : []),
      ];
      for (const key of read) expect(allowed, `${route} reads ${key}`).toContain(key);
    }
    expect(covered).toBeGreaterThan(40);
  });
});
