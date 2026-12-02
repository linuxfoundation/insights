// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createTinybirdClient } from '../src/client.js';
import type { TinybirdRequestWrapper } from '../src/types.js';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

const BASE_URL = 'https://tb.test';
const TOKEN = 'test-token';

const mockResult = {
  data: [{ key: 'value' }],
  meta: [{ name: 'key', type: 'String' }],
  rows: 1,
  statistics: { elapsed: 0.1, rows_read: 100, bytes_read: 1000 },
};

function okResponse(body: unknown) {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    json: () => Promise.resolve(body),
  } as unknown as Response;
}

describe('createTinybirdClient — fetch()', () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(okResponse(mockResult));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('makes a GET request with correct URL and auth header', async () => {
    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    const result = await client.fetch('/mock-path', { key: 'value' });

    expect(mockFetch).toHaveBeenCalledOnce();
    const [url, init] = mockFetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${BASE_URL}/mock-path?key=value`);
    expect((init.headers as Record<string, string>)['Authorization']).toBe(`Bearer ${TOKEN}`);
    expect(result).toEqual(mockResult);
  });

  it('strips trailing slashes from baseUrl to avoid double slashes in the request URL', async () => {
    const client = createTinybirdClient({ baseUrl: `${BASE_URL}/`, token: TOKEN });

    await client.fetch('/mock-path', { key: 'value' });

    const [url] = mockFetch.mock.calls[0] as [string];
    expect(url).toBe(`${BASE_URL}/mock-path?key=value`);
  });

  it('omits undefined, null, and empty-string query values', async () => {
    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    await client.fetch('/mock-path', {
      param1: 'value1',
      param2: '',
      param3: undefined,
      param4: null,
    });

    const [url] = mockFetch.mock.calls[0] as [string];
    expect(url).toBe(`${BASE_URL}/mock-path?param1=value1`);
  });

  it('encodes array values with raw commas (required by Tinybird Array() params)', async () => {
    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    await client.fetch('/mock-path', { ids: ['a', 'b', 'c'] });

    const [url] = mockFetch.mock.calls[0] as [string];
    // Tinybird expects raw commas between array elements, not %2C
    expect(url).toContain('ids=a,b,c');
  });

  it('uses default base URL when none provided', async () => {
    const client = createTinybirdClient({
      token: TOKEN,
    });

    await client.fetch('/mock-path', { key: 'value' });

    const [url] = mockFetch.mock.calls[0] as [string];
    expect(url).toBe('https://api.us-west-2.aws.tinybird.co/mock-path?key=value');
  });

  it('does not perform a bucket lookup when bucketId is explicitly 0', async () => {
    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    await client.fetch('/mock-path', { project: 'k8s', bucketId: 0 });

    // A falsy-but-valid bucketId of 0 must be treated as already resolved —
    // only the real query should fire, never an extra project_buckets lookup.
    expect(mockFetch).toHaveBeenCalledOnce();
    const [url] = mockFetch.mock.calls[0] as [string];
    expect(url).toContain('bucketId=0');
  });

  it('throws TinybirdClientError on non-2xx response', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Internal Server Error',
      text: () => Promise.resolve('Internal Server Error'),
      json: () => Promise.resolve({}),
    } as unknown as Response);

    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    await expect(client.fetch('/mock-path', {})).rejects.toMatchObject({ statusCode: 500 });
  });

  it('retries once on a transient 503 response, then succeeds', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
        text: () => Promise.resolve(''),
        json: () => Promise.resolve({}),
      } as unknown as Response)
      .mockResolvedValueOnce(okResponse(mockResult));

    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    const result = await client.fetch('/mock-path', {});

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result).toEqual(mockResult);
  });

  it('retries once on a network error, then succeeds', async () => {
    mockFetch
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce(okResponse(mockResult));

    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    const result = await client.fetch('/mock-path', {});

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(result).toEqual(mockResult);
  });

  it('gives up after exhausting the single retry on repeated 429s', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 429,
      statusText: 'Too Many Requests',
      text: () => Promise.resolve(''),
      json: () => Promise.resolve({}),
    } as unknown as Response);

    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    await expect(client.fetch('/mock-path', {})).rejects.toMatchObject({ statusCode: 429 });
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('does not retry a non-retryable 400 response', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 400,
      statusText: 'Bad Request',
      text: () => Promise.resolve(''),
      json: () => Promise.resolve({}),
    } as unknown as Response);

    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    await expect(client.fetch('/mock-path', {})).rejects.toMatchObject({ statusCode: 400 });
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it('does not retry POST requests on a transient 503', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      text: () => Promise.resolve(''),
      json: () => Promise.resolve({}),
    } as unknown as Response);

    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    await expect(client.post('/mock-path', {})).rejects.toMatchObject({ statusCode: 503 });
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it.each([
    ['project', { project: '' }],
    ['slug', { slug: '  ' }],
    ['collectionSlug', { collectionSlug: '' }],
  ])('rejects an empty %s scope without calling Tinybird', async (_key, query) => {
    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    await expect(client.fetch('/v0/pipes/health_score_stars.json', query)).rejects.toMatchObject({
      name: 'TinybirdEmptyScopeError',
      statusCode: 400,
    });
    await expect(client.post('/v0/pipes/health_score_stars.json', query)).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('still sends an unscoped query when the scope key is omitted', async () => {
    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN });

    await client.fetch('/v0/pipes/projects_list.json', { project: undefined, limit: 10 });

    const [url] = mockFetch.mock.calls[0] as [string];
    expect(url).toBe(`${BASE_URL}/v0/pipes/projects_list.json?limit=10`);
  });
});

describe('createTinybirdClient — wrapRequest', () => {
  const response = (status: number) =>
    ({
      ok: status < 400,
      status,
      statusText: String(status),
      text: () => Promise.resolve(''),
      json: () => Promise.resolve(mockResult),
    }) as unknown as Response;

  const passThrough = () => {
    const wrapper = vi.fn();
    const wrapRequest: TinybirdRequestWrapper = (path, params, send) => {
      wrapper(path, params);
      return send();
    };
    return Object.assign(wrapRequest, { mock: wrapper.mock });
  };

  const cacheStub = () => {
    const store = new Map<string, number>();
    return {
      getItem: (key: string) => Promise.resolve(store.get(key)),
      setItem: (key: string, value: number) => {
        store.set(key, value);
        return Promise.resolve();
      },
      removeItem: (key: string) => {
        store.delete(key);
        return Promise.resolve();
      },
      getKeys: (prefix: string) =>
        Promise.resolve([...store.keys()].filter((key) => key.startsWith(prefix))),
    };
  };

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    mockFetch.mockReset();
    mockFetch.mockResolvedValue(okResponse(mockResult));
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it('wraps each request once with its path and params', async () => {
    const wrapRequest = passThrough();
    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN, wrapRequest });

    await client.fetch('/mock-path', { key: 'value', bucketId: 7 });

    expect(wrapRequest.mock.calls).toHaveLength(1);
    expect(wrapRequest.mock.calls[0]?.slice(0, 2)).toEqual([
      '/mock-path',
      { key: 'value', bucketId: 7 },
    ]);
  });

  it('keeps a retried GET inside a single wrapped call', async () => {
    mockFetch.mockResolvedValueOnce(response(503)).mockResolvedValueOnce(response(200));
    const wrapRequest = passThrough();
    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN, wrapRequest });

    await client.fetch('/mock-path', {});

    expect(wrapRequest.mock.calls).toHaveLength(1);
    expect(mockFetch).toHaveBeenCalledTimes(2);
  });

  it('skips bucket cache hits', async () => {
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve(
        okResponse(
          url.includes('project_buckets') ? { ...mockResult, data: [{ bucketId: 7 }] } : mockResult,
        ),
      ),
    );
    const wrapRequest = passThrough();
    const client = createTinybirdClient({
      baseUrl: BASE_URL,
      token: TOKEN,
      bucketCache: cacheStub(),
      wrapRequest,
    });

    await client.fetch('/v0/pipes/x.json', { project: 'p' });
    await client.fetch('/v0/pipes/x.json', { project: 'p' });

    expect(wrapRequest.mock.calls.map(([path]) => path)).toEqual([
      '/v0/pipes/project_buckets.json',
      '/v0/pipes/x.json',
      '/v0/pipes/x.json',
    ]);
    expect(wrapRequest.mock.calls[1]?.[1]).toMatchObject({ project: 'p', bucketId: 7 });
  });

  it('wraps the collection bucket lookup apart from the pipe', async () => {
    mockFetch.mockImplementation((url: string) =>
      Promise.resolve(
        okResponse(
          url.includes('collection_buckets')
            ? { ...mockResult, data: [{ bucketId: 3 }] }
            : mockResult,
        ),
      ),
    );
    const wrapRequest = passThrough();
    const client = createTinybirdClient({ baseUrl: BASE_URL, token: TOKEN, wrapRequest });

    await client.fetch('/v0/pipes/x.json', { collectionSlug: 'c' });

    expect(wrapRequest.mock.calls.map(([path]) => path)).toEqual([
      '/v0/pipes/collection_buckets.json',
      '/v0/pipes/x.json',
    ]);
    expect(wrapRequest.mock.calls[1]?.[1]).toMatchObject({ collectionSlug: 'c', bucketId: 3 });
  });
});
