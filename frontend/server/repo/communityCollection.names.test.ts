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
  if (sql.includes('FROM collections WHERE slug = $1')) {
    return { rows: takenSlugs.includes(params[0] as string) ? [{}] : [] };
  }
  if (sql.includes('SELECT COUNT(*)::int AS total FROM collections')) {
    return { rows: [{ total: 0 }] };
  }
  if (sql.includes('SELECT "ssoUserId"')) {
    return { rows: [{ ssoUserId: OWNER, name: currentName, description: null, isPrivate: true }] };
  }
  if (sql.includes('INSERT INTO collections') || sql.includes('UPDATE collections')) {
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

const insertedSlug = () => writes.find((w) => w.sql.includes('INSERT'))!.params[2] as string;

describe('create', () => {
  it('keeps the plain slug when it is free', async () => {
    await repo.create({ name: 'My Stack', ssoUserId: OWNER, isPrivate: true });
    expect(insertedSlug()).toBe('my-stack');
  });

  it('suffixes the slug instead of failing when another collection holds it', async () => {
    takenSlugs = ['my-stack'];
    await repo.create({ name: 'My Stack', ssoUserId: OWNER, isPrivate: true });
    expect(insertedSlug()).toMatch(/^my-stack-[0-9a-f]{6}$/);
  });

  it('never reuses a slug a deleted collection held', async () => {
    takenSlugs = ['my-stack'];
    await repo.create({ name: 'My Stack', ssoUserId: OWNER, isPrivate: true });
    const slugCheck = clientQuery.mock.calls.find(([sql]) => sql.includes('WHERE slug = $1'))!;
    expect(slugCheck[0]).not.toContain('deletedAt');
    expect(insertedSlug()).not.toBe('my-stack');
  });

  it('draws another suffix when the first one is taken', async () => {
    const takenSuffixes: string[] = [];
    const original = clientQuery.getMockImplementation()!;
    clientQuery.mockImplementation(async (sql: string, params: unknown[] = []) => {
      const slug = params[0] as string;
      if (sql.includes('WHERE slug = $1') && slug !== 'my-stack' && takenSuffixes.length === 0) {
        takenSuffixes.push(slug);
        return { rows: [{}] };
      }
      return original(sql, params);
    });
    takenSlugs = ['my-stack'];

    try {
      await repo.create({ name: 'My Stack', ssoUserId: OWNER, isPrivate: true });
    } finally {
      clientQuery.mockImplementation(original);
    }

    expect(clientQuery.mock.calls.filter(([sql]) => sql.includes('WHERE slug = $1'))).toHaveLength(
      3,
    );
    expect(insertedSlug()).toMatch(/^my-stack-[0-9a-f]{6}$/);
    expect(insertedSlug()).not.toBe(takenSuffixes[0]);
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
    expect(clientQuery.mock.calls.some(([sql]) => sql.includes('WHERE slug = $1'))).toBe(false);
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
