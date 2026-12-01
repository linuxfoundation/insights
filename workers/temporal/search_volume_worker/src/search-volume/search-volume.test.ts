// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { afterEach, beforeEach, mock, test } from 'node:test';

import { DbStore } from '@crowd/database';

import { updateSearchVolume } from './search-volume';

const projects = [
  { id: 'p-normal', slug: 'kubernetes', isLF: true },
  { id: 'p-constructor', slug: 'constructor', isLF: false },
  { id: 'p-proto', slug: '__proto__', isLF: false },
  { id: 'p-tostring', slug: 'toString', isLF: false },
  { id: 'p-constructor-2', slug: 'constructor', isLF: false },
];

function jsonResponse(body: unknown): Response {
  return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
}

let keRequests: string[][];
let inserted: unknown[][];

function fakeDb(): DbStore {
  return {
    connection: () => ({
      query: async (_sql: string, params: unknown[]) => {
        inserted.push(params);
      },
    }),
  } as unknown as DbStore;
}

beforeEach(() => {
  keRequests = [];
  inserted = [];
  process.env.NUXT_TINYBIRD_TOKEN = 'test';
  process.env.KEYWORDS_EVERYWHERE_API_KEY = 'test';

  mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/v0/pipes/projects_list.json')) {
      const params = new URL(url).searchParams;
      if (params.get('count') === 'true') return jsonResponse({ data: [{ 'count(id)': 5 }] });
      return jsonResponse({ data: params.get('page') === '0' ? projects : [] });
    }
    const { kw } = JSON.parse(String(init?.body));
    keRequests.push(kw);
    return jsonResponse({
      data: kw.map((keyword: string) => ({
        keyword,
        trend: [{ month: 'October', year: '2026', value: 100 }],
      })),
    });
  });
});

afterEach(() => mock.restoreAll());

test('slugs named after Object.prototype members are fetched and stored like any other', async () => {
  await updateSearchVolume(fakeDb(), {});

  assert.deepEqual(keRequests, [['kubernetes', 'constructor', '__proto__', 'toString']]);
  assert.deepEqual(inserted.map(([projectId, slug]) => [projectId, slug]).sort(), [
    ['p-constructor', 'constructor'],
    ['p-constructor-2', 'constructor'],
    ['p-normal', 'kubernetes'],
    ['p-proto', '__proto__'],
    ['p-tostring', 'toString'],
  ]);
});

test('a failing page is skipped and later pages are still stored', async () => {
  let pageCalls = 0;
  mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/v0/pipes/projects_list.json')) {
      const params = new URL(url).searchParams;
      if (params.get('count') === 'true') return jsonResponse({ data: [{ 'count(id)': 2 }] });
      const page = Number(params.get('page'));
      pageCalls++;
      return jsonResponse({ data: page < 2 ? [projects[page]] : [] });
    }
    const { kw } = JSON.parse(String(init?.body));
    // A null item makes the response mapping throw for the first page only.
    return jsonResponse({
      data:
        kw[0] === 'kubernetes'
          ? [null]
          : [{ keyword: kw[0], trend: [{ month: 'October', year: '2026', value: 1 }] }],
    });
  });

  await updateSearchVolume(fakeDb(), { batchSize: 1 });

  assert.equal(pageCalls, 3);
  assert.deepEqual(
    inserted.map(([projectId]) => projectId),
    ['p-constructor'],
  );
});

test('the run fails when every Keywords Everywhere request fails', async () => {
  mock.method(globalThis, 'fetch', async (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('/v0/pipes/projects_list.json')) {
      const params = new URL(url).searchParams;
      if (params.get('count') === 'true') return jsonResponse({ data: [{ 'count(id)': 5 }] });
      return jsonResponse({ data: params.get('page') === '0' ? projects : [] });
    }
    return new Response('unavailable', { status: 503 });
  });

  await assert.rejects(updateSearchVolume(fakeDb(), {}), /All 1 search volume batches failed/);
  assert.equal(inserted.length, 0);
});
