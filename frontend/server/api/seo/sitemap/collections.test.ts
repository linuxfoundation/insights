// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mockQuery = vi.fn();
const { mockRuntimeConfig } = vi.hoisted(() => ({ mockRuntimeConfig: vi.fn() }));

vi.mock('~~/server/utils/db', () => ({ getCMDbPool: vi.fn(() => ({ query: mockQuery })) }));

global.defineSitemapEventHandler = vi.fn((handler) => handler) as never;
mockNuxtImport('useRuntimeConfig', (original) => () => ({ ...original(), ...mockRuntimeConfig() }));

let handler: () => Promise<{ loc: string }[]>;

beforeAll(async () => {
  handler = (await import('./collections')).default as never;
});

beforeEach(() => {
  mockQuery.mockReset();
  mockRuntimeConfig.mockReturnValue({ cmDbEnabled: true });
});

describe('collections sitemap source', () => {
  it('lists only public, non-deleted collections', async () => {
    mockQuery.mockResolvedValue({ rows: [{ slug: 'cncf' }, { slug: 'my-public-list' }] });

    expect(await handler()).toEqual([
      { loc: '/collection/details/cncf' },
      { loc: '/collection/details/my-public-list' },
    ]);
    const [sql] = mockQuery.mock.calls[0]!;
    expect(sql).toContain('"deletedAt" IS NULL');
    expect(sql).toContain('"isPrivate" = false');
  });

  it('turns off the sitemap module cache, which visibility changes cannot clear', async () => {
    const { default: config } = await import('~~/setup/sitemap');
    expect(config.sitemap.cacheMaxAgeSeconds).toBe(0);
  });

  it('answers 503 when the collections database is off', async () => {
    mockRuntimeConfig.mockReturnValue({ cmDbEnabled: false });
    await expect(handler()).rejects.toMatchObject({ statusCode: 503 });
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
