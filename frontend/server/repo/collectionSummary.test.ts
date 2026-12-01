// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { Pool } from 'pg';
import { describe, it, expect, vi } from 'vitest';

import { CollectionLikeRepository } from './collectionLike.repo';
import { fetchCollectionSummaries } from './collectionSummary';
import { CommunityCollectionRepository } from './communityCollection.repo';

function createPool(handlers: { match: string; rows: unknown[] }[]) {
  const query = vi.fn(async (sql: string) => {
    const handler = handlers.find((h) => sql.includes(h.match));
    return { rows: handler ? handler.rows : [] };
  });
  return { pool: { query } as unknown as Pool, query };
}

const featuredRow = (collectionId: string, name: string, projectCount: number) => ({
  collectionId,
  name,
  slug: `${name}-slug`,
  logoUrl: `${name}.png`,
  projectCount,
});

describe('fetchCollectionSummaries', () => {
  it('returns counts and featured projects per collection from aggregate queries', async () => {
    const { pool, query } = createPool([
      {
        match: '"projectCount"',
        rows: [featuredRow('c1', 'alpha', 7), featuredRow('c1', 'beta', 7)],
      },
      {
        match: 'GROUP BY cr."collectionId"',
        rows: [{ collectionId: 'c1', repositoryCount: 3 }],
      },
    ]);

    const result = await fetchCollectionSummaries(pool, ['c1', 'c2'], {
      enabledProjectsOnly: true,
      preferStarred: true,
    });

    expect(result.get('c1')).toEqual({
      projectCount: 7,
      repositoryCount: 3,
      featuredProjects: [
        { name: 'alpha', slug: 'alpha-slug', logo: 'alpha.png' },
        { name: 'beta', slug: 'beta-slug', logo: 'beta.png' },
      ],
    });
    expect(result.get('c2')).toEqual({ projectCount: 0, repositoryCount: 0, featuredProjects: [] });

    const sql = query.mock.calls.map(([s]) => String(s)).join('\n');
    expect(sql).toContain('<= 5');
    expect(sql).not.toContain('r.url');
  });

  it('filters disabled projects and prefers starred ones only when asked', async () => {
    const on = createPool([]);
    await fetchCollectionSummaries(on.pool, ['c1'], {
      enabledProjectsOnly: true,
      preferStarred: true,
    });
    const onSql = on.query.mock.calls.map(([s]) => String(s)).join('\n');
    expect(onSql).toContain('ip.enabled = true');
    expect(onSql).toContain('NOT "hasStarred" OR starred');

    const off = createPool([]);
    await fetchCollectionSummaries(off.pool, ['c1'], {
      enabledProjectsOnly: false,
      preferStarred: false,
    });
    const offSql = off.query.mock.calls.map(([s]) => String(s)).join('\n');
    expect(offSql).not.toContain('ip.enabled = true');
    expect(offSql).not.toContain('NOT "hasStarred" OR starred');
  });
});

describe('list payloads', () => {
  const collectionRow = { id: 'c1', name: 'one', slug: 'one', ssoUserId: 'u1' };

  it('CommunityCollectionRepository.query does not return repositoryUrls', async () => {
    const { pool } = createPool([
      { match: 'FROM collections c', rows: [collectionRow] },
      { match: 'COUNT(*)::int as total', rows: [{ total: 1 }] },
      { match: '"projectCount"', rows: [featuredRow('c1', 'alpha', 400)] },
      { match: 'GROUP BY cr."collectionId"', rows: [{ collectionId: 'c1', repositoryCount: 900 }] },
    ]);

    const { data } = await new CommunityCollectionRepository(pool).query({
      page: 0,
      pageSize: 10,
    });

    expect(data[0]).toMatchObject({ projectCount: 400, repositoryCount: 900 });
    expect(data[0]).not.toHaveProperty('repositoryUrls');
    expect(data[0]!.featuredProjects).toHaveLength(1);
  });

  it('CommunityCollectionRepository.findBySsoUserId does not return repositoryUrls', async () => {
    const { pool } = createPool([
      { match: 'SELECT * FROM collections', rows: [collectionRow] },
      { match: 'COUNT(*)::int as total', rows: [{ total: 1 }] },
      { match: '"projectCount"', rows: [featuredRow('c1', 'alpha', 2)] },
      { match: 'GROUP BY cr."collectionId"', rows: [{ collectionId: 'c1', repositoryCount: 5 }] },
    ]);

    const { data } = await new CommunityCollectionRepository(pool).findBySsoUserId('u1');

    expect(data[0]).toMatchObject({ projectCount: 2, repositoryCount: 5 });
    expect(data[0]).not.toHaveProperty('repositoryUrls');
  });

  it('CollectionLikeRepository.findLikedByUser does not return repositoryUrls', async () => {
    const { pool } = createPool([
      { match: 'FROM "collectionLikes" cl', rows: [collectionRow] },
      { match: 'COUNT(*)::int AS total', rows: [{ total: 1 }] },
      { match: '"projectCount"', rows: [featuredRow('c1', 'alpha', 2)] },
      { match: 'GROUP BY cr."collectionId"', rows: [{ collectionId: 'c1', repositoryCount: 5 }] },
      { match: 'AS "likeCount"', rows: [{ collectionId: 'c1', likeCount: 4 }] },
    ]);

    const { data } = await new CollectionLikeRepository(pool).findLikedByUser('u1');

    expect(data[0]).toMatchObject({ projectCount: 2, repositoryCount: 5, likeCount: 4 });
    expect(data[0]).not.toHaveProperty('repositoryUrls');
  });

  it('CollectionLikeRepository.findLikedByUser hides private collections the liker does not own', async () => {
    const { pool, query } = createPool([]);

    await new CollectionLikeRepository(pool).findLikedByUser('u1');

    const likeQueries = query.mock.calls
      .map((c) => String(c[0]))
      .filter((sql) => sql.includes('FROM "collectionLikes" cl'));
    expect(likeQueries).toHaveLength(2);
    for (const sql of likeQueries) {
      expect(sql).toContain('c."isPrivate" = false OR c."ssoUserId" = cl."ssoUserId"');
    }
  });

  it('CollectionLikeRepository.findLikedIds selects only collection ids', async () => {
    const { pool, query } = createPool([
      { match: 'cl."collectionId"', rows: [{ id: 'c1' }, { id: 'c2' }] },
    ]);

    const ids = await new CollectionLikeRepository(pool).findLikedIds('u1');

    expect(ids).toEqual(['c1', 'c2']);
    expect(String(query.mock.calls[0]![0])).toContain(
      'c."isPrivate" = false OR c."ssoUserId" = cl."ssoUserId"',
    );
    expect(query).toHaveBeenCalledTimes(1);
    expect(String(query.mock.calls[0]![0])).not.toContain('LIMIT');
  });
});
