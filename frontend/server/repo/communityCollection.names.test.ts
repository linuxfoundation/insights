// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CommunityCollectionRepository } from './communityCollection.repo';

const ID = '00000000-0000-0000-0000-000000000001';
const OWNER = 'auth0|owner';

// Answers by SQL shape: which names are curated, which slugs any row (deleted included) holds.
let curatedNames: string[] = [];
let takenSlugs: string[] = [];
let currentName = 'Old Name';
const writes: { sql: string; params: unknown[] }[] = [];

const clientQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (sql.includes('"ssoUserId" IS NULL') && sql.includes('name = $1')) {
    return { rows: curatedNames.includes(params[0] as string) ? [{}] : [] };
  }
  if (sql.includes('SELECT COUNT(*)::int AS total FROM collections')) {
    return { rows: [{ total: 0 }] };
  }
  if (sql.includes('SELECT "ssoUserId"')) {
    return { rows: [{ ssoUserId: OWNER, name: currentName, description: null, isPrivate: true }] };
  }
  if (sql.includes('INSERT INTO collections')) {
    writes.push({ sql, params });
    // The insert's NOT EXISTS guard: any row holding the slug, deleted included, blocks it.
    return { rows: takenSlugs.includes(params[2] as string) ? [] : [{ id: ID }] };
  }
  if (sql.includes('UPDATE collections')) {
    writes.push({ sql, params });
    return { rows: [{ id: ID }] };
  }
  return { rows: [] };
});

const pool = {
  connect: async () => ({ query: clientQuery, release: () => {} }),
  query: vi.fn(async (sql: string) =>
    sql.includes('SELECT * FROM collections') ? { rows: [{ id: ID }] } : { rows: [] },
  ),
} as unknown as Pool;
const repo = new CommunityCollectionRepository(pool);

beforeEach(() => {
  curatedNames = [];
  takenSlugs = [];
  currentName = 'Old Name';
  writes.length = 0;
  clientQuery.mockClear();
});

const SLUG = /^my-stack-[0-9a-f]{6}$/;
const inserts = () => writes.filter((w) => w.sql.includes('INSERT'));
const insertedSlug = () => inserts().at(-1)!.params[2] as string;

describe('create', () => {
  it('always suffixes the slug, even when the plain slug is free', async () => {
    await repo.create({ name: 'My Stack', ssoUserId: OWNER, isPrivate: true });
    expect(insertedSlug()).toMatch(SLUG);
  });

  it('never reads other collections by slug before the insert', async () => {
    await repo.create({ name: 'My Stack', ssoUserId: OWNER, isPrivate: true });
    const slugReads = clientQuery.mock.calls.filter(
      ([sql]) => sql.includes('slug = $') && !sql.includes('INSERT'),
    );
    expect(slugReads).toHaveLength(0);
  });

  it('draws a new suffix when the slug unique index rejects the insert', async () => {
    const original = clientQuery.getMockImplementation()!;
    clientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('INSERT INTO collections') && inserts().length === 0) {
        writes.push({ sql, params });
        throw { code: '23505', constraint: 'idx_collections_slug_unique' };
      }
      return original(sql, params);
    });

    try {
      await repo.create({ name: 'My Stack', ssoUserId: OWNER, isPrivate: true });
    } finally {
      clientQuery.mockImplementation(original);
    }

    expect(inserts()).toHaveLength(2);
    expect(inserts()[0].params[2]).not.toBe(insertedSlug());
    expect(insertedSlug()).toMatch(SLUG);
    expect(clientQuery.mock.calls.map(([sql]) => sql)).toContain(
      'ROLLBACK TO SAVEPOINT collection_slug',
    );
  });

  it('draws a new suffix when any row, deleted included, already held the slug', async () => {
    const original = clientQuery.getMockImplementation()!;
    clientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('INSERT INTO collections') && inserts().length === 0) {
        takenSlugs = [params[2] as string];
      }
      return original(sql, params);
    });

    try {
      await repo.create({ name: 'My Stack', ssoUserId: OWNER, isPrivate: true });
    } finally {
      clientQuery.mockImplementation(original);
    }

    expect(inserts()[0].sql).toContain(
      'WHERE NOT EXISTS (SELECT 1 FROM collections WHERE slug = $3)',
    );
    expect(inserts()).toHaveLength(2);
    expect(insertedSlug()).not.toBe(takenSlugs[0]);
  });

  it('does not retry other unique violations', async () => {
    const original = clientQuery.getMockImplementation()!;
    clientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('INSERT INTO collections')) {
        writes.push({ sql, params });
        throw { code: '23505', constraint: 'unique_collection_name_per_owner' };
      }
      return original(sql, params);
    });

    try {
      await expect(
        repo.create({ name: 'My Stack', ssoUserId: OWNER, isPrivate: true }),
      ).rejects.toMatchObject({ statusCode: 409 });
    } finally {
      clientQuery.mockImplementation(original);
    }

    expect(inserts()).toHaveLength(1);
  });

  it('answers 409 for a curated collection name', async () => {
    curatedNames = ['CNCF'];
    await expect(repo.create({ name: 'CNCF', ssoUserId: OWNER })).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(writes).toHaveLength(0);
  });
});

describe('update', () => {
  it('keeps the slug on rename, so the old slug is never released', async () => {
    await repo.update(ID, OWNER, { name: 'Renamed' });
    const write = writes.find((w) => w.sql.includes('UPDATE'))!;
    expect(write.sql).toContain('name =');
    expect(write.sql).not.toContain('slug =');
    expect(clientQuery.mock.calls.some(([sql]) => sql.includes('slug = $'))).toBe(false);
  });

  it('keeps the slug when the name is unchanged', async () => {
    currentName = 'My Stack';
    takenSlugs = ['my-stack'];
    await repo.update(ID, OWNER, { name: 'My Stack', description: 'new text' });
    const write = writes.find((w) => w.sql.includes('UPDATE'))!;
    expect(write.sql).not.toContain('slug =');
    expect(write.sql).not.toContain('name =');
  });

  it('answers 409 when renaming to a curated collection name', async () => {
    curatedNames = ['CNCF'];
    await expect(repo.update(ID, OWNER, { name: 'CNCF' })).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(writes).toHaveLength(0);
  });
});
