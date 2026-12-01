// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { Pool } from 'pg';
import { describe, it, expect, vi } from 'vitest';

import {
  CommunityCollectionRepository,
  MAX_COLLECTIONS_PER_USER,
} from './communityCollection.repo';

global.createError = vi.fn((error) => error);

type Row = { collectionId: string; id: string; deletedAt: Date | null };

// In-memory stand-in for the membership tables, enough for create and update.
function createDb(collectionCount = 0) {
  const projects: Row[] = [];
  const repos: Row[] = [];
  const writes = { count: 0 };
  const knownProjects = new Set(['p1', 'p2', 'p3', 'p4']);
  const knownRepos: Record<string, string> = { u1: 'r1', u2: 'r2', u3: 'r3' };

  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    const table = sql.includes('"collectionsInsightsProjects"') ? projects : repos;
    const idCol = table === projects ? 'insightsProjectId' : 'repoId';

    if (sql.startsWith('SELECT COUNT(*)::int AS total FROM collections')) {
      return { rows: [{ total: collectionCount }] };
    }
    if (sql.includes('INSERT INTO collections')) {
      return { rows: [{ id: 'c1' }] };
    }
    if (sql.includes('SELECT "ssoUserId"')) {
      return { rows: [{ ssoUserId: 'u' }] };
    }
    if (sql.includes('FROM "insightsProjects"')) {
      return {
        rows: (params[0] as string[]).filter((id) => knownProjects.has(id)).map((id) => ({ id })),
      };
    }
    if (sql.includes('FROM repositories')) {
      const urls = (params[0] as string[]).filter((u) => knownRepos[u]);
      return { rows: urls.map((url) => ({ id: knownRepos[url], url })) };
    }
    if (sql.startsWith('UPDATE "collections') && sql.includes('"deletedAt" = NULL')) {
      const ids = params[1] as string[];
      const revived: Record<string, string>[] = [];
      for (const id of ids) {
        const row = table
          .filter((r) => r.collectionId === params[0] && r.id === id && r.deletedAt)
          .at(-1);
        if (row) {
          row.deletedAt = null;
          writes.count++;
          revived.push({ [idCol]: id });
        }
      }
      return { rows: revived };
    }
    if (sql.startsWith('UPDATE "collections')) {
      const wanted = (params[1] as string[] | undefined) ?? [];
      for (const r of table) {
        if (r.collectionId === params[0] && !r.deletedAt && !wanted.includes(r.id)) {
          r.deletedAt = new Date();
          writes.count++;
        }
      }
      return { rows: [] };
    }
    if (sql.startsWith(`SELECT "${idCol}"`)) {
      return {
        rows: table
          .filter((r) => r.collectionId === params[0] && !r.deletedAt)
          .map((r) => ({ [idCol]: r.id })),
      };
    }
    if (sql.startsWith('INSERT INTO "collections')) {
      for (const id of params.slice(1) as string[]) {
        table.push({ collectionId: params[0] as string, id, deletedAt: null });
        writes.count++;
      }
      return { rows: [] };
    }
    return { rows: [] };
  });

  const pool = {
    connect: async () => ({ query, release: vi.fn() }),
    query,
  } as unknown as Pool;

  const repo = new CommunityCollectionRepository(pool);
  vi.spyOn(repo, 'findById').mockResolvedValue({ id: 'c1' } as never);
  const active = (rows: Row[]) =>
    rows
      .filter((r) => !r.deletedAt)
      .map((r) => r.id)
      .sort();

  return { repo, projects, repos, active, writes };
}

describe('community collection membership writes', () => {
  it('reuses soft-deleted rows when updates alternate between two sets', async () => {
    const { repo, projects, repos, active } = createDb();
    const a = { projects: ['p1', 'p2'], repositoryUrls: ['u1'] };
    const b = { projects: ['p3', 'p4'], repositoryUrls: ['u2'] };

    for (const input of [a, b, a, b, a]) {
      await repo.update('c1', 'u', input);
    }

    expect(projects).toHaveLength(4);
    expect(repos).toHaveLength(2);
    expect(active(projects)).toEqual(['p1', 'p2']);
    expect(active(repos)).toEqual(['r1']);
  });

  it('does not add rows when the same update is repeated', async () => {
    const { repo, projects, repos, writes } = createDb();
    const input = { projects: ['p1', 'p2'], repositoryUrls: ['u1', 'u2'] };

    await repo.update('c1', 'u', input);
    writes.count = 0;
    await repo.update('c1', 'u', input);
    await repo.update('c1', 'u', input);

    expect(writes.count).toBe(0);
    expect(projects).toHaveLength(2);
    expect(repos).toHaveLength(2);
  });

  it('writes only the members that changed', async () => {
    const { repo, projects, repos, active, writes } = createDb();
    await repo.update('c1', 'u', { projects: ['p1', 'p2'], repositoryUrls: ['u1', 'u2'] });
    writes.count = 0;

    await repo.update('c1', 'u', { projects: ['p2', 'p3'], repositoryUrls: ['u2', 'u3'] });

    // One removal and one addition per table.
    expect(writes.count).toBe(4);
    expect(active(projects)).toEqual(['p2', 'p3']);
    expect(active(repos)).toEqual(['r2', 'r3']);
    expect(projects).toHaveLength(3);
    expect(repos).toHaveLength(3);
  });

  it('clears membership when given empty lists', async () => {
    const { repo, projects, repos, active } = createDb();
    await repo.update('c1', 'u', { projects: ['p1'], repositoryUrls: ['u1'] });

    await repo.update('c1', 'u', { projects: [], repositoryUrls: [] });

    expect(active(projects)).toEqual([]);
    expect(active(repos)).toEqual([]);
  });

  it('rejects unknown project ids', async () => {
    const { repo } = createDb();

    await expect(repo.update('c1', 'u', { projects: ['p1', 'nope'] })).rejects.toMatchObject({
      statusCode: 400,
    });
  });
});

describe('collections per user', () => {
  it('allows creating below the limit', async () => {
    const { repo } = createDb(MAX_COLLECTIONS_PER_USER - 1);

    await expect(repo.create({ name: 'List', ssoUserId: 'u' })).resolves.toBeDefined();
  });

  it('rejects creating at the limit', async () => {
    const { repo } = createDb(MAX_COLLECTIONS_PER_USER);

    await expect(repo.create({ name: 'List', ssoUserId: 'u' })).rejects.toMatchObject({
      statusCode: 400,
    });
  });
});
