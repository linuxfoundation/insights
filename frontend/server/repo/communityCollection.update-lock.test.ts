// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { Pool } from 'pg';
import { describe, it, expect, vi } from 'vitest';

import { CommunityCollectionRepository } from './communityCollection.repo';

global.createError = vi.fn((error) => error);

function createRepo() {
  const calls: string[] = [];
  const query = vi.fn(async (sql: string) => {
    calls.push(sql.trim().split(/\s+/).slice(0, 2).join(' '));
    if (sql.includes('FOR NO KEY UPDATE')) {
      return { rows: [{ ssoUserId: 'u', name: 'List', description: null, isPrivate: true }] };
    }
    return { rows: [] };
  });
  const pool = { connect: async () => ({ query, release: vi.fn() }) } as unknown as Pool;
  const repo = new CommunityCollectionRepository(pool);
  vi.spyOn(repo, 'findById').mockResolvedValue({ id: 'c1' } as never);
  return { repo, query, calls };
}

describe('CommunityCollectionRepository.update', () => {
  it('locks the row and passes its state to the hook before writing', async () => {
    const { repo, query, calls } = createRepo();
    const hook = vi.fn(() => {
      calls.push('hook');
    });

    await repo.update('c1', 'u', { description: 'New' }, hook);

    expect(query.mock.calls[1][0]).toContain('FOR NO KEY UPDATE');
    expect(hook).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'List', description: null, isPrivate: true }),
    );
    expect(calls).toEqual(['BEGIN', 'SELECT "ssoUserId",', 'hook', 'UPDATE collections', 'COMMIT']);
  });

  it('rolls back without writing when the hook throws', async () => {
    const { repo, calls } = createRepo();

    await expect(
      repo.update('c1', 'u', { name: 'Blocked' }, () => {
        throw { statusCode: 409 };
      }),
    ).rejects.toMatchObject({ statusCode: 409 });

    expect(calls).toEqual(['BEGIN', 'SELECT "ssoUserId",', 'ROLLBACK']);
  });

  it('reads the owned row for pre-lock moderation without a transaction or lock', async () => {
    const query = vi.fn(async () => ({
      rows: [{ ssoUserId: 'u', name: 'List', description: null, isPrivate: false }],
    }));
    const pool = { query, connect: vi.fn() } as unknown as Pool;
    const repo = new CommunityCollectionRepository(pool);

    await expect(repo.findOwnedState('c1', 'u')).resolves.toMatchObject({ isPrivate: false });
    await expect(repo.findOwnedState('c1', 'other')).rejects.toMatchObject({ statusCode: 403 });

    expect(query.mock.calls[0][0]).not.toContain('FOR NO KEY UPDATE');
    expect(pool.connect).not.toHaveBeenCalled();
  });
});

describe('CommunityCollectionRepository.destroy', () => {
  it('reports the visibility the locked row had before the delete', async () => {
    const { repo, calls } = createRepo();

    await expect(repo.destroy('c1', 'u')).resolves.toEqual({ wasPublic: false });
    expect(calls[1]).toBe('SELECT "ssoUserId",');
    expect(calls.at(-1)).toBe('COMMIT');
  });
});
