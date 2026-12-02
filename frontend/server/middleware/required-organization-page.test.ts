// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetchFromTinybird = vi.fn();

vi.mock('~~/server/data/tinybird/tinybird', () => ({
  fetchFromTinybird: (...args: unknown[]) => mockFetchFromTinybird(...args),
}));

type CachedOptions = { validate: (entry: { value: unknown }) => boolean };
let cachedOptions: CachedOptions;

global.defineEventHandler = vi.fn((handler) => handler) as never;
global.createError = vi.fn((error) => error) as never;
global.defineCachedFunction = vi.fn((fn, options) => {
  cachedOptions = options;
  return fn;
}) as never;

let handler: (event: H3Event) => Promise<void>;

beforeAll(async () => {
  handler = (await import('./required-organization-page')).default as never;
});

beforeEach(() => {
  mockFetchFromTinybird.mockReset();
});

const eventFor = (path: string, method = 'GET') => ({ path, method }) as H3Event;

describe('organization page existence middleware', () => {
  it('lets requests for a known company through', async () => {
    mockFetchFromTinybird.mockResolvedValue({ data: [{ id: 'org' }] });

    await expect(handler(eventFor('/api/organization-page/google/contributors'))).resolves.toBe(
      undefined,
    );
    expect(mockFetchFromTinybird).toHaveBeenCalledWith('/v0/pipes/org_page_profile.json', {
      orgSlug: 'google',
    });
  });

  it('returns 404 for an unknown company before the route cache runs', async () => {
    mockFetchFromTinybird.mockResolvedValue({ data: [] });

    await expect(
      handler(eventFor('/api/organization-page/made-up-1/kpis?x=1')),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockFetchFromTinybird).toHaveBeenCalledWith('/v0/pipes/org_page_profile.json', {
      orgSlug: 'made-up-1',
    });
  });

  it('caches only companies that exist', () => {
    expect(cachedOptions.validate({ value: true })).toBe(true);
    expect(cachedOptions.validate({ value: false })).toBe(false);
  });

  it('rejects a malformed slug with 400', async () => {
    await expect(handler(eventFor('/api/organization-page/%E0%A4%A/kpis'))).rejects.toMatchObject({
      statusCode: 400,
    });
  });

  it('rejects an encoded path prefix, which would skip the shared rate-limit bucket', async () => {
    await expect(handler(eventFor('/api/%6Frganization-page/made-up/kpis'))).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(mockFetchFromTinybird).not.toHaveBeenCalled();
  });

  it('runs no lookup for methods outside the rate-limit bucket', async () => {
    await handler(eventFor('/api/organization-page/made-up/kpis', 'POST'));

    expect(mockFetchFromTinybird).not.toHaveBeenCalled();
  });

  it('checks a slug hidden behind an encoded slash', async () => {
    mockFetchFromTinybird.mockResolvedValue({ data: [] });

    await expect(
      handler(eventFor('/api/organization-page/%2Fmade-up-1/contributors')),
    ).rejects.toMatchObject({ statusCode: 404 });
    expect(mockFetchFromTinybird).toHaveBeenCalledWith('/v0/pipes/org_page_profile.json', {
      orgSlug: '/made-up-1',
    });
  });

  it('404s an empty slug without a lookup', async () => {
    await expect(handler(eventFor('/api/organization-page//kpis'))).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(mockFetchFromTinybird).not.toHaveBeenCalled();
  });

  it('lets the request through when the existence check itself fails', async () => {
    mockFetchFromTinybird.mockRejectedValue(new Error('tinybird down'));

    await expect(handler(eventFor('/api/organization-page/google/kpis'))).resolves.toBeUndefined();
  });

  it('ignores other routes', async () => {
    await handler(eventFor('/api/organization/metrics'));

    expect(mockFetchFromTinybird).not.toHaveBeenCalled();
  });
});
