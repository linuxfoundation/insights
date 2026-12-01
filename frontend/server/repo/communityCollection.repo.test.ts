// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CommunityCollectionRepository } from './communityCollection.repo';

vi.mock('./collectionSummary', () => ({
  fetchCollectionSummaries: vi.fn(async (_pool: unknown, ids: string[]) => {
    return new Map(
      ids.map((id) => [id, { projectCount: 0, repositoryCount: 0, featuredProjects: [] }]),
    );
  }),
}));

const OWNER = 'auth0|owner-login';

const row = (id: string, ssoUserId: string | null) => ({
  id,
  name: id,
  slug: id,
  isPrivate: false,
  ssoUserId,
  ownerName: ssoUserId ? 'Owner Name' : null,
  ownerLogo: null,
});

const mockQuery = vi.fn();
const repo = new CommunityCollectionRepository({ query: mockQuery } as unknown as Pool);

beforeEach(() => {
  mockQuery.mockReset();
});

describe('query', () => {
  it('returns isCommunity instead of the owner id', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [row('mine', OWNER), row('curated', null)] })
      .mockResolvedValueOnce({ rows: [{ total: 2 }] })
      .mockResolvedValueOnce({ rows: [] });

    const { data } = await repo.query({ page: 0, pageSize: 10 });

    expect(data.map((c) => c.isCommunity)).toEqual([true, false]);
    expect(data[0]!.owner).toEqual({ name: 'Owner Name', logo: '' });
    expect(JSON.stringify(data)).not.toContain(OWNER);
    expect(data[0]).not.toHaveProperty('ssoUserId');
  });
});

describe('findBySlug', () => {
  const findAs = async (viewer: string | null, owner: string | null = OWNER) => {
    mockQuery
      .mockResolvedValueOnce({ rows: [row('list', owner)] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ likeCount: 0 }] });
    return repo.findBySlug('list', viewer);
  };

  it.each([
    ['an anonymous caller', null],
    ['another user', 'auth0|someone-else'],
  ])('hides the owner id from %s', async (_label, viewer) => {
    const collection = await findAs(viewer);

    expect(collection).toMatchObject({ isCommunity: true, isOwner: false });
    expect(collection).not.toHaveProperty('ssoUserId');
    expect(JSON.stringify(collection)).not.toContain(OWNER);
  });

  it('flags the owner', async () => {
    expect(await findAs(OWNER)).toMatchObject({ isCommunity: true, isOwner: true });
  });

  it('flags a curated collection', async () => {
    expect(await findAs(null, null)).toMatchObject({ isCommunity: false, isOwner: false });
  });
});
