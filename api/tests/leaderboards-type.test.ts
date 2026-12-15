// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it, vi } from 'vitest';

const collectionExists = vi.hoisted(() => vi.fn());
vi.mock('../src/lib/collections-db.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/collections-db.js')>()),
  collectionExists,
}));

import { leaderboardTypes, toEntry } from '../src/lib/leaderboards.js';
import {
  callsTo,
  mockFetch,
  pipeCalls,
  queryString,
  tinybirdStub,
  useApp,
} from './helpers/tinybird.js';

const route = '/v1-alpha/leaderboards/stars';
const pipePath = '/v0/pipes/leaderboards.json';
const cursorFor = (offset: number) => Buffer.from(String(offset)).toString('base64url');

const row = (rank: number) => ({
  rank,
  id: `id-${rank}`,
  segmentId: 'segment-1',
  name: `Project ${rank}`,
  slug: `project-${rank}`,
  logoUrl: '',
  leaderboardType: 'stars',
  value: 100 - rank,
  previousPeriodValue: 90 - rank,
  collectionsSlugs: ['cncf'],
  isLF: 1,
  githubHandleArray: [],
  status: 'active',
  totalCount: 11192,
});

// The pipe pages by row: `limit` rows from `offset`.
let all: unknown[] = [];

const { get } = useApp();

beforeEach(() => {
  collectionExists.mockReset();
  collectionExists.mockImplementation(async (_request, slug: string) => slug === 'cncf');
  all = Array.from({ length: 5 }, (_, index) => row(index + 1));
  mockFetch.mockImplementation(
    tinybirdStub((url) => {
      if (url.pathname !== pipePath) {
        throw new Error(`unexpected Tinybird call to ${url.pathname}`);
      }
      const start = Number(url.searchParams.get('offset'));
      return all.slice(start, start + Number(url.searchParams.get('limit')));
    }),
  );
});

const windowsAsked = () =>
  callsTo(pipePath).map((url) => [url.searchParams.get('limit'), url.searchParams.get('offset')]);

interface Body {
  type: string;
  data: { rank: number; name: string }[];
  pageSize: number;
  nextCursor: string | null;
}

const bodyOf = async (params: Record<string, string> = {}, path = route) => {
  const res = await get(`${path}?${queryString(params)}`);
  expect(res.statusCode).toBe(200);
  return res.json<Body>();
};
const ranks = (body: Body) => body.data.map((entry) => entry.rank);

describe('Tinybird call (AC1)', () => {
  it('asks the pipe once for the type and one row more than pageSize from offset 0', async () => {
    await bodyOf();
    expect(pipeCalls()).toHaveLength(1);
    const [call] = callsTo(pipePath);
    expect(call?.searchParams.get('leaderboardType')).toBe('stars');
    expect(windowsAsked()).toEqual([['51', '0']]);
    expect(call?.searchParams.has('page')).toBe(false);
    expect(call?.searchParams.has('pageSize')).toBe(false);
    expect(call?.searchParams.has('search')).toBe(false);
    expect(call?.searchParams.has('collectionSlug')).toBe(false);
  });

  it.each([
    ['_', '\\_'],
    ['50%', '50\\%'],
    ['a\\b', 'a\\\\b'],
  ])('escapes the LIKE wildcards of search %s', async (search, sent) => {
    await bodyOf({ search });
    expect(callsTo(pipePath)[0]?.searchParams.get('search')).toBe(sent);
  });

  it('forwards search and collectionSlug', async () => {
    await bodyOf({ search: 'kube', collectionSlug: 'cncf' });
    const [call] = callsTo(pipePath);
    expect(call?.searchParams.get('search')).toBe('kube');
    expect(call?.searchParams.get('collectionSlug')).toBe('cncf');
  });

  it('leaves out empty search and collectionSlug', async () => {
    await bodyOf({ search: '', collectionSlug: '' });
    const [call] = callsTo(pipePath);
    expect(call?.searchParams.has('search')).toBe(false);
    expect(call?.searchParams.has('collectionSlug')).toBe(false);
  });
});

describe('collectionSlug visibility', () => {
  it.each(['no-such-collection', 'someone-elses-private-list'])(
    'answers 404 for %s without calling Tinybird',
    async (collectionSlug) => {
      const res = await get(`${route}?${queryString({ collectionSlug })}`);
      expect(res.statusCode).toBe(404);
      expect(res.json()).toMatchObject({ code: 'not_found', message: 'Collection not found' });
      expect(collectionExists.mock.calls[0]?.[1]).toBe(collectionSlug);
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it('skips the lookup without collectionSlug', async () => {
    await bodyOf();
    expect(collectionExists).not.toHaveBeenCalled();
  });
});

describe('type (AC2)', () => {
  it.each(['nope', 'longest-running', 'Stars'])(
    'answers 400 for type %s before calling Tinybird',
    async (type) => {
      const res = await get(`/v1-alpha/leaderboards/${type}`);
      expect(res.statusCode).toBe(400);
      expect(mockFetch).not.toHaveBeenCalled();
    },
  );

  it.each(leaderboardTypes.map((entry) => entry.type))('accepts %s', async (type) => {
    await bodyOf({}, `/v1-alpha/leaderboards/${type}`);
    expect(callsTo(pipePath)[0]?.searchParams.get('leaderboardType')).toBe(type);
  });
});

describe('paging (AC3, AC4)', () => {
  it('asks for one row past the page from the cursor offset', async () => {
    const body = await bodyOf({ pageSize: '2', cursor: cursorFor(2) });
    expect(windowsAsked()).toEqual([['3', '2']]);
    expect(ranks(body)).toEqual([3, 4]);
    expect(body.nextCursor).toBe(cursorFor(4));
  });

  it('keeps its position for a cursor issued under another pageSize', async () => {
    const body = await bodyOf({ pageSize: '2', cursor: cursorFor(1) });
    expect(windowsAsked()).toEqual([['3', '1']]);
    expect(ranks(body)).toEqual([2, 3]);
  });

  it('follows nextCursor until the rows run out', async () => {
    const first = await bodyOf({ pageSize: '2' });
    expect(ranks(first)).toEqual([1, 2]);
    expect(first.pageSize).toBe(2);
    const second = await bodyOf({ pageSize: '2', cursor: first.nextCursor! });
    expect(ranks(second)).toEqual([3, 4]);
    const last = await bodyOf({ pageSize: '2', cursor: second.nextCursor! });
    expect(ranks(last)).toEqual([5]);
    expect(last.nextCursor).toBeNull();
  });

  it('answers nextCursor null when the page ends on the last row', async () => {
    all = all.slice(0, 4);
    const body = await bodyOf({ pageSize: '2', cursor: cursorFor(2) });
    expect(ranks(body)).toEqual([3, 4]);
    expect(body.nextCursor).toBeNull();
  });

  it('decides the next page from the extra row, not from totalCount', async () => {
    const body = await bodyOf({ pageSize: '5' });
    expect(ranks(body)).toHaveLength(5);
    expect(body.nextCursor).toBeNull();
  });
});

describe('response (AC5)', () => {
  it('returns the catalog entry with the mapped entries', async () => {
    all = [row(1)];
    const catalog = leaderboardTypes.find((entry) => entry.type === 'stars');
    expect(await bodyOf()).toEqual({
      ...catalog,
      data: [toEntry(row(1))],
      pageSize: 50,
      nextCursor: null,
    });
  });

  it('keeps global ranks under a filter', async () => {
    all = [row(1523), row(1556)];
    expect(ranks(await bodyOf({ search: 'kube' }))).toEqual([1523, 1556]);
  });
});

describe('contributors bot exclusion', () => {
  const contributorsRoute = '/v1-alpha/leaderboards/contributors';
  const contributor = (rank: number, name: string, overrides: Record<string, unknown> = {}) => ({
    ...row(rank),
    name,
    slug: '',
    leaderboardType: 'contributors',
    isLF: 0,
    status: '',
    githubHandleArray: [name],
    ...overrides,
  });
  const rankedContributors = () => [
    contributor(1, 'octocat'),
    contributor(2, 'roboclaw-bot'),
    contributor(3, 'monalisa'),
    contributor(4, 'defunkt'),
    contributor(5, 'peter'),
  ];

  it('fills the page with humans and ranks the survivors', async () => {
    all = rankedContributors();
    const body = await bodyOf({ pageSize: '2' }, contributorsRoute);
    expect(body.data.map((entry) => entry.name)).toEqual(['octocat', 'monalisa']);
    expect(ranks(body)).toEqual([1, 2]);
    expect(body.nextCursor).toBe(cursorFor(2));
  });

  it('pages over human ranks from a cursor', async () => {
    all = rankedContributors();
    const body = await bodyOf({ pageSize: '2', cursor: cursorFor(2) }, contributorsRoute);
    expect(body.data.map((entry) => entry.name)).toEqual(['defunkt', 'peter']);
    expect(ranks(body)).toEqual([3, 4]);
    expect(body.nextCursor).toBeNull();
  });

  it('excludes a GitHub App account by its avatar path', async () => {
    all = [
      contributor(1, 'deployment-status-posthog', {
        logoUrl: 'https://avatars.githubusercontent.com/in/2516669?v=4',
      }),
      contributor(2, 'octocat'),
    ];
    const body = await bodyOf({}, contributorsRoute);
    expect(body.data.map((entry) => entry.name)).toEqual(['octocat']);
    expect(ranks(body)).toEqual([1]);
  });

  it('keeps a member whose handles include a human one', async () => {
    all = [contributor(1, 'Some Human', { githubHandleArray: ['roboclaw-bot', 'somehuman'] })];
    const body = await bodyOf({}, contributorsRoute);
    expect(body.data.map((entry) => entry.name)).toEqual(['Some Human']);
  });
});

describe('row guard (AC6)', () => {
  it('answers 503 for a row failing the entry guard', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    all = [{ ...row(1), rank: 0 }];
    const res = await get(route);
    expect(res.statusCode).toBe(503);
    expect(res.json().code).toBe('upstream_unavailable');
    vi.restoreAllMocks();
  });
});
