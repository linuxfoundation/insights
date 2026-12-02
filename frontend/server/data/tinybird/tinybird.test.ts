// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { DateTime } from 'luxon';
import { beforeEach, describe, expect, it, vi } from 'vitest';

process.env.NUXT_TINYBIRD_CALLER_SLOTS = '2';

const mockGetBucketIdForProject = vi.fn();
vi.mock('./bucket-cache', () => ({
  getBucketIdForProject: (...args: unknown[]) => mockGetBucketIdForProject(...args),
}));
process.env.NUXT_TINYBIRD_CALLER_QUEUE_LIMIT = '3';

// Mock the entire lib so the shim is isolated
const mockClientFetch = vi.fn();
const mockClientPost = vi.fn();
const mockClientIngest = vi.fn();

const MockTinybirdClientError = vi.hoisted(
  () =>
    class TinybirdClientError extends Error {
      constructor(
        public statusCode: number,
        message: string,
      ) {
        super(message);
      }
    },
);

vi.mock('@lfx-insights/tinybird-client', async (importActual) => ({
  ...(await importActual<typeof import('@lfx-insights/tinybird-client')>()),
  createTinybirdClient: () => ({
    fetch: mockClientFetch,
    post: mockClientPost,
    ingest: mockClientIngest,
    getBucketIdForProject: vi.fn(),
  }),
  TinybirdClientError: MockTinybirdClientError,
  TinybirdEmptyScopeError: class TinybirdEmptyScopeError extends MockTinybirdClientError {
    constructor(key: string) {
      super(400, `Empty ${key} parameter`);
    }
  },
  TinybirdQueueFullError: class TinybirdQueueFullError extends MockTinybirdClientError {
    constructor() {
      super(503, 'Tinybird request queue full');
    }
  },
  TinybirdQueueTimeoutError: class TinybirdQueueTimeoutError extends MockTinybirdClientError {
    constructor() {
      super(503, 'Tinybird request queue timeout');
    }
  },
}));

const mockResult = {
  data: [{ key: 'value' }],
  meta: [{ name: 'key', type: 'String' }],
  rows: 1,
  statistics: { elapsed: 0.1, rows_read: 100, bytes_read: 1000 },
};

describe('fetchFromTinybird shim', () => {
  beforeEach(() => {
    mockClientFetch.mockReset().mockResolvedValue(mockResult);
    mockClientPost.mockReset().mockResolvedValue(mockResult);
    mockClientIngest.mockReset().mockResolvedValue(true);
  });

  it('passes query through to the client', async () => {
    const { fetchFromTinybird } = await import('./tinybird');

    await fetchFromTinybird('/mock-path', { key: 'value' });

    expect(mockClientFetch).toHaveBeenCalledWith('/mock-path', { key: 'value' });
  });

  it('serializes DateTime values to tinybird date strings', async () => {
    const { fetchFromTinybird } = await import('./tinybird');

    await fetchFromTinybird('/mock-path', {
      dateParam: DateTime.fromISO('2025-03-20T12:30:00'),
    });

    const [, query] = mockClientFetch.mock.calls[0] as [string, Record<string, unknown>];
    expect(query.dateParam).toBe('2025-03-20 00:00:00');
  });

  it.each([
    ['an unparseable date', DateTime.fromISO('not-a-date')],
    ['a date before 1970', DateTime.utc(1900, 1, 1)],
    ['a date years in the future', DateTime.utc().plus({ years: 5 })],
  ])('rejects %s with 400 before calling Tinybird', async (_label, startDate) => {
    const { fetchFromTinybird } = await import('./tinybird');

    await expect(fetchFromTinybird('/mock-path', { startDate })).rejects.toMatchObject({
      statusCode: 400,
    });
    expect(mockClientFetch).not.toHaveBeenCalled();
  });

  it('rejects a bad date before looking up the project bucket', async () => {
    const { fetchFromTinybird } = await import('./tinybird');
    await expect(
      fetchFromTinybird('/mock-path', { project: 'k8s', startDate: DateTime.utc(1800, 1, 1) }),
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mockGetBucketIdForProject).not.toHaveBeenCalled();
  });

  it('passes undefined/null values through (client filters them)', async () => {
    const { fetchFromTinybird } = await import('./tinybird');

    await fetchFromTinybird('/mock-path', {
      present: 'yes',
      missing: undefined,
      empty: null,
    });

    const [, query] = mockClientFetch.mock.calls[0] as [string, Record<string, unknown>];
    expect(query.present).toBe('yes');
    expect(query.missing).toBeUndefined();
    expect(query.empty).toBeNull();
  });

  it('re-throws TinybirdClientError as H3 createError with the same statusCode', async () => {
    const { TinybirdClientError } = await import('@lfx-insights/tinybird-client');
    mockClientFetch.mockRejectedValue(new TinybirdClientError(429, 'rate limited'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { fetchFromTinybird } = await import('./tinybird');

    await expect(fetchFromTinybird('/mock-path', {})).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('/mock-path'));

    error.mockRestore();
  });

  it.each(['TinybirdQueueFullError', 'TinybirdQueueTimeoutError'] as const)(
    'reports %s as a busy server instead of a Tinybird failure',
    async (errorClass) => {
      const lib = await import('@lfx-insights/tinybird-client');
      mockClientFetch.mockRejectedValue(new lib[errorClass]());
      const error = vi.spyOn(console, 'error').mockImplementation(() => {});

      const { fetchFromTinybird } = await import('./tinybird');

      await expect(fetchFromTinybird('/v0/pipes/mock.json', {})).rejects.toMatchObject({
        statusCode: 503,
        statusMessage: 'Server busy, try again shortly',
      });
      expect(error).not.toHaveBeenCalled();

      error.mockRestore();
    },
  );

  it('reports an empty project scope as a bad request', async () => {
    const lib = await import('@lfx-insights/tinybird-client');
    mockClientFetch.mockRejectedValue(new lib.TinybirdEmptyScopeError('project'));

    const { fetchFromTinybird } = await import('./tinybird');

    await expect(
      fetchFromTinybird('/v0/pipes/health_score_stars.json', { project: '' }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it('re-throws non-TinybirdClientError errors unchanged', async () => {
    const original = new Error('network failure');
    mockClientFetch.mockRejectedValue(original);

    const { fetchFromTinybird } = await import('./tinybird');

    await expect(fetchFromTinybird('/mock-path', {})).rejects.toThrow('network failure');
  });
});

describe('postToTinybird shim', () => {
  beforeEach(() => {
    mockClientFetch.mockReset().mockResolvedValue(mockResult);
    mockClientPost.mockReset().mockResolvedValue(mockResult);
    mockClientIngest.mockReset().mockResolvedValue(true);
  });

  it('passes params through to the client and serializes DateTime values', async () => {
    const { postToTinybird } = await import('./tinybird');

    const result = await postToTinybird('/mock-path', {
      key: 'value',
      dateParam: DateTime.fromISO('2025-03-20T12:30:00'),
    });

    expect(mockClientPost).toHaveBeenCalledWith('/mock-path', {
      key: 'value',
      dateParam: '2025-03-20 00:00:00',
    });
    expect(result).toBe(mockResult);
  });

  it('re-throws TinybirdClientError as H3 createError with the same statusCode', async () => {
    const { TinybirdClientError } = await import('@lfx-insights/tinybird-client');
    mockClientPost.mockRejectedValue(new TinybirdClientError(429, 'rate limited'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { postToTinybird } = await import('./tinybird');

    await expect(postToTinybird('/mock-path', {})).rejects.toMatchObject({
      statusCode: 429,
    });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('/mock-path'));

    error.mockRestore();
  });

  it('re-throws non-TinybirdClientError errors unchanged', async () => {
    const original = new Error('network failure');
    mockClientPost.mockRejectedValue(original);

    const { postToTinybird } = await import('./tinybird');

    await expect(postToTinybird('/mock-path', {})).rejects.toThrow('network failure');
  });
});

describe('addDataToTinybirdDatasource shim', () => {
  beforeEach(() => {
    mockClientFetch.mockReset().mockResolvedValue(mockResult);
    mockClientPost.mockReset().mockResolvedValue(mockResult);
    mockClientIngest.mockReset().mockResolvedValue(true);
  });

  it('passes datasource and data through to the client', async () => {
    const { addDataToTinybirdDatasource } = await import('./tinybird');

    const result = await addDataToTinybirdDatasource('my_datasource', { foo: 'bar' });

    expect(mockClientIngest).toHaveBeenCalledWith('my_datasource', { foo: 'bar' });
    expect(result).toBe(true);
  });

  it('re-throws TinybirdClientError as H3 createError with the same statusCode', async () => {
    const { TinybirdClientError } = await import('@lfx-insights/tinybird-client');
    mockClientIngest.mockRejectedValue(new TinybirdClientError(503, 'unavailable'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});

    const { addDataToTinybirdDatasource } = await import('./tinybird');

    await expect(addDataToTinybirdDatasource('my_datasource', {})).rejects.toMatchObject({
      statusCode: 503,
    });
    expect(error).toHaveBeenCalledWith(expect.stringContaining('my_datasource'));

    error.mockRestore();
  });

  it('re-throws non-TinybirdClientError errors unchanged', async () => {
    const original = new Error('network failure');
    mockClientIngest.mockRejectedValue(original);

    const { addDataToTinybirdDatasource } = await import('./tinybird');

    await expect(addDataToTinybirdDatasource('my_datasource', {})).rejects.toThrow(
      'network failure',
    );
  });
});

describe('per-client Tinybird slots', () => {
  const eventFrom = (ip: string) => ({
    headers: new Headers({ 'cf-connecting-ip': ip }),
    node: { req: { headers: { 'cf-connecting-ip': ip }, socket: { destroyed: false } } },
  });
  let currentEvent: ReturnType<typeof eventFrom> | undefined;

  beforeEach(() => {
    mockClientFetch.mockReset();
    vi.stubGlobal('useRuntimeConfig', () => ({ rateLimiter: { secret: 's' } }));
    vi.stubGlobal('useEvent', () => {
      if (!currentEvent) throw new Error('no request context');
      return currentEvent;
    });
  });

  it("refuses one client's overflow with 429 while another client's query still runs", async () => {
    const { fetchFromTinybird } = await import('./tinybird');
    let release!: () => void;
    const gate = new Promise<void>((done) => {
      release = done;
    });
    mockClientFetch.mockImplementation(async () => {
      await gate;
      return mockResult;
    });

    // Separate requests from one address, so one refused request doesn't drop the others.
    const heavy = Array.from({ length: 5 }, () => {
      currentEvent = eventFrom('203.0.113.7');
      return fetchFromTinybird('/v0/pipes/health_score_stars.json', {});
    });
    currentEvent = eventFrom('203.0.113.7');
    const overflow = fetchFromTinybird('/v0/pipes/health_score_forks.json', {});
    await expect(overflow).rejects.toMatchObject({ statusCode: 429 });
    expect(mockClientFetch).toHaveBeenCalledTimes(2);

    currentEvent = eventFrom('198.51.100.9');
    const other = fetchFromTinybird('/v0/pipes/active_contributors.json', {});
    await new Promise((done) => setImmediate(done));
    expect(mockClientFetch).toHaveBeenCalledTimes(3);

    release();
    await expect(Promise.all([...heavy, other])).resolves.toHaveLength(6);
    currentEvent = undefined;
  });

  it("drops a failed request's queued queries instead of running them", async () => {
    const { fetchFromTinybird } = await import('./tinybird');
    let fail!: (err: Error) => void;
    mockClientFetch
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            fail = reject;
          }),
      )
      .mockImplementationOnce(() => new Promise(() => {}));

    currentEvent = eventFrom('203.0.113.8');
    const first = fetchFromTinybird('/v0/pipes/health_score_stars.json', {});
    void fetchFromTinybird('/v0/pipes/health_score_forks.json', {});
    const queued = fetchFromTinybird('/v0/pipes/health_score_issues.json', {});
    await new Promise((done) => setImmediate(done));

    fail(new Error('boom'));
    await expect(first).rejects.toThrow('boom');
    await expect(queued).rejects.toMatchObject({ statusCode: 429 });
    expect(mockClientFetch).toHaveBeenCalledTimes(2);
    currentEvent = undefined;
  });

  it('runs unbounded outside a request context', async () => {
    const { fetchFromTinybird } = await import('./tinybird');
    mockClientFetch.mockResolvedValue(mockResult);
    currentEvent = undefined;

    await Promise.all(
      Array.from({ length: 10 }, () => fetchFromTinybird('/v0/pipes/mock.json', {})),
    );

    expect(mockClientFetch).toHaveBeenCalledTimes(10);
  });
});
