// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { randomBytes } from 'node:crypto';

import type { Pool, PoolClient } from 'pg';

import { generateSlug } from '~~/server/utils/common';

import { fetchCollectionSummaries } from './collectionSummary';

export interface CommunityCollection {
  id: string;
  name: string;
  description: string;
  slug: string;
  isPrivate: boolean;
  ssoUserId: string;
  logoUrl: string | null;
  color: string | null;
  imageUrl: string | null;
  projects: string[];
  repositoryUrls?: string[];
  repositoryCount: number;
  createdAt: string;
  updatedAt: string;
}

// Public responses carry flags instead of the owner's Auth0 subject id.
export type PublicCommunityCollection = Omit<CommunityCollection, 'ssoUserId'> & {
  isCommunity: boolean;
  isOwner?: boolean;
};

export interface CreateCommunityCollectionInput {
  name: string;
  description?: string;
  isPrivate?: boolean;
  ssoUserId: string;
  projects?: string[];
  repositoryUrls?: string[];
}

export interface UpdateCommunityCollectionInput {
  name?: string;
  description?: string;
  isPrivate?: boolean;
  projects?: string[];
  repositoryUrls?: string[];
}

export interface LockedCollectionState {
  name: string;
  description: string | null;
  isPrivate: boolean;
}

export const MAX_COLLECTIONS_PER_USER = 100;

const SLUG_UNIQUE_INDEX = 'idx_collections_slug_unique';
const MAX_SLUG_ATTEMPTS = 5;

export class CommunityCollectionRepository {
  constructor(private pool: Pool) {}

  async create(input: CreateCommunityCollectionInput): Promise<CommunityCollection> {
    const client = await this.pool.connect();
    let collectionId: string;

    try {
      await client.query('BEGIN');

      await client.query(`SELECT pg_advisory_xact_lock(hashtext('collections:' || $1))`, [
        input.ssoUserId,
      ]);
      const countResult = await client.query(
        `SELECT COUNT(*)::int AS total FROM collections WHERE "ssoUserId" = $1 AND "deletedAt" IS NULL`,
        [input.ssoUserId],
      );
      if (countResult.rows[0].total >= MAX_COLLECTIONS_PER_USER) {
        throw createError({
          statusCode: 400,
          statusMessage: `You can have at most ${MAX_COLLECTIONS_PER_USER} collections`,
        });
      }

      await this.assertNameNotCurated(client, input.name);

      collectionId = await this.insertWithRandomSlug(client, input);

      if (input.projects?.length) {
        await this.connectProjects(client, collectionId, input.projects);
      }

      if (input.repositoryUrls?.length) {
        await this.connectRepositories(client, collectionId, input.repositoryUrls);
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      this.handlePgError(error);
      throw error;
    } finally {
      client.release();
    }

    return this.findById(collectionId);
  }

  async update(
    id: string,
    ssoUserId: string,
    input: UpdateCommunityCollectionInput,
    // Runs under the row lock; keep it synchronous so no network call holds the lock.
    beforeWrite?: (current: LockedCollectionState) => void,
  ): Promise<CommunityCollection> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      const current = await this.validateOwnership(client, id, ssoUserId);
      await beforeWrite?.(current);

      const { projects, repositoryUrls, ...collectionData } = input;

      const fields: string[] = [];
      const values: unknown[] = [];
      let paramIndex = 1;

      // A rename keeps the slug: a released slug would still map to these members downstream.
      if (collectionData.name !== undefined && collectionData.name !== current.name) {
        await this.assertNameNotCurated(client, collectionData.name);

        fields.push(`name = $${paramIndex}`);
        values.push(collectionData.name);
        paramIndex++;
      }

      if (collectionData.description !== undefined) {
        fields.push(`description = $${paramIndex}`);
        values.push(collectionData.description);
        paramIndex++;
      }

      if (collectionData.isPrivate !== undefined) {
        fields.push(`"isPrivate" = $${paramIndex}`);
        values.push(collectionData.isPrivate);
        paramIndex++;
      }

      if (fields.length > 0) {
        fields.push(`"updatedAt" = NOW()`);
        await client.query(
          `UPDATE collections SET ${fields.join(', ')} WHERE id = $${paramIndex} AND "deletedAt" IS NULL`,
          [...values, id],
        );
      }

      if (projects !== undefined) {
        await this.syncProjects(client, id, projects);
      }

      if (repositoryUrls !== undefined) {
        await this.syncRepositories(client, id, repositoryUrls);
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      this.handlePgError(error);
      throw error;
    } finally {
      client.release();
    }

    return this.findById(id);
  }

  // Returns whether the collection was public before the delete.
  async destroy(id: string, ssoUserId: string): Promise<{ wasPublic: boolean }> {
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      const current = await this.validateOwnership(client, id, ssoUserId);

      await this.disconnectProjects(client, id);
      await this.disconnectRepositories(client, id);

      await client.query(
        `UPDATE collections SET "deletedAt" = NOW(), "updatedAt" = NOW() WHERE id = $1 AND "deletedAt" IS NULL`,
        [id],
      );

      await client.query('COMMIT');
      return { wasPublic: !current.isPrivate };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async findById(id: string): Promise<CommunityCollection> {
    const collectionResult = await this.pool.query(
      `SELECT * FROM collections WHERE id = $1 AND "deletedAt" IS NULL`,
      [id],
    );

    if (collectionResult.rows.length === 0) {
      throw createError({ statusCode: 404, statusMessage: 'Collection not found' });
    }

    const [projectsResult, reposResult] = await Promise.all([
      this.pool.query(
        `SELECT "insightsProjectId" FROM "collectionsInsightsProjects" WHERE "collectionId" = $1 AND "deletedAt" IS NULL`,
        [id],
      ),
      this.pool.query(
        `SELECT r.url FROM "collectionsRepositories" cr
         JOIN repositories r ON r.id = cr."repoId" AND r."deletedAt" IS NULL
         WHERE cr."collectionId" = $1 AND cr."deletedAt" IS NULL`,
        [id],
      ),
    ]);

    const repositoryUrls = reposResult.rows.map((r: { url: string }) => r.url);

    return {
      ...collectionResult.rows[0],
      projects: projectsResult.rows.map((r: { insightsProjectId: string }) => r.insightsProjectId),
      repositoryUrls,
      repositoryCount: repositoryUrls.length,
    };
  }

  async query(options: {
    page: number;
    pageSize: number;
    search?: string;
    categoryIds?: string;
    type?: string;
    orderByField?: string;
    orderByDirection?: string;
    ids?: string[];
    excludeIds?: string[];
  }): Promise<{ data: PublicCommunityCollection[]; total: number }> {
    const {
      page,
      pageSize,
      search,
      categoryIds,
      type,
      orderByField,
      orderByDirection,
      ids,
      excludeIds,
    } = options;

    const conditions: string[] = ['c."deletedAt" IS NULL', 'c."isPrivate" = false'];
    const params: unknown[] = [];
    let paramIndex = 1;

    if (ids && ids.length > 0) {
      conditions.push(`c.id = ANY($${paramIndex})`);
      params.push(ids);
      paramIndex++;
    }

    if (excludeIds && excludeIds.length > 0) {
      conditions.push(`c.id != ALL($${paramIndex})`);
      params.push(excludeIds);
      paramIndex++;
    }

    if (search) {
      conditions.push(`c.name ILIKE $${paramIndex}`);
      params.push(`%${search}%`);
      paramIndex++;
    }

    if (categoryIds) {
      const ids = categoryIds.split(',');
      conditions.push(`c."categoryId" = ANY($${paramIndex})`);
      params.push(ids);
      paramIndex++;
    }

    if (type === 'community') {
      conditions.push(`c."ssoUserId" IS NOT NULL`);
    } else if (type === 'curated') {
      conditions.push(`c."ssoUserId" IS NULL`);
    }

    const where = conditions.join(' AND ');

    const orderDir = orderByDirection?.toUpperCase() === 'DESC' ? 'DESC' : 'ASC';

    // Computed sort fields require subqueries
    const computedOrderFields: Record<string, string> = {
      projectCount: `(SELECT COUNT(*) FROM "collectionsInsightsProjects" cip WHERE cip."collectionId" = c.id AND cip."deletedAt" IS NULL)`,
      likeCount: `(SELECT COUNT(*) FROM "collectionLikes" cl WHERE cl."collectionId" = c.id AND cl."deletedAt" IS NULL)`,
    };

    const allowedOrderFields: Record<string, string> = {
      name: 'c.name',
      starred: 'c.starred',
      createdAt: 'c."createdAt"',
    };

    let orderClause: string;
    if (orderByField === 'starred') {
      orderClause = `c.starred DESC, c.name ASC`;
    } else if (computedOrderFields[orderByField || '']) {
      orderClause = `${computedOrderFields[orderByField!]} ${orderDir}`;
    } else {
      const orderField = allowedOrderFields[orderByField || 'name'] || 'c.name';
      orderClause = `${orderField} ${orderDir}`;
    }

    const offset = page * pageSize;

    const [collectionsResult, countResult] = await Promise.all([
      this.pool.query(
        `SELECT c.*, u."displayName" AS "ownerName", u."avatarUrl" AS "ownerLogo"
         FROM collections c
         LEFT JOIN "insightsSsoUsers" u ON u.id = c."ssoUserId"
         WHERE ${where}
         ORDER BY ${orderClause} LIMIT $${paramIndex} OFFSET $${paramIndex + 1}`,
        [...params, pageSize, offset],
      ),
      this.pool.query(`SELECT COUNT(*)::int as total FROM collections c WHERE ${where}`, params),
    ]);

    const collections = collectionsResult.rows;
    const total = countResult.rows[0]?.total || 0;

    if (collections.length === 0) {
      return { data: [], total };
    }

    const collectionIds = collections.map((r: { id: string }) => r.id);
    const [summaries, likeCountResult] = await Promise.all([
      fetchCollectionSummaries(this.pool, collectionIds, {
        enabledProjectsOnly: true,
        preferStarred: true,
      }),
      this.pool.query(
        `SELECT "collectionId", COUNT(*)::int AS "likeCount"
         FROM "collectionLikes"
         WHERE "collectionId" = ANY($1) AND "deletedAt" IS NULL
         GROUP BY "collectionId"`,
        [collectionIds],
      ),
    ]);

    const likeCountByCollection = new Map<string, number>();
    for (const row of likeCountResult.rows) {
      likeCountByCollection.set(row.collectionId, row.likeCount);
    }

    return {
      data: collections.map(
        (c: CommunityCollection & { ownerName?: string; ownerLogo?: string }) => {
          const { ssoUserId: owner, ownerName, ownerLogo, ...rest } = c;
          const summary = summaries.get(c.id)!;

          return {
            ...rest,
            isCommunity: owner != null,
            ...summary,
            owner: ownerName
              ? {
                  name: ownerName,
                  logo: ownerLogo || '',
                }
              : undefined,
            likeCount: likeCountByCollection.get(c.id) || 0,
          };
        },
      ),
      total,
    };
  }

  async findBySlug(
    slug: string,
    ssoUserId?: string | null,
  ): Promise<
    | (PublicCommunityCollection & {
        projectCount: number;
        featuredProjects: { name: string; slug: string; logo: string }[];
      })
    | null
  > {
    const collectionResult = await this.pool.query(
      `SELECT c.*, u."displayName" AS "ownerName", u."avatarUrl" AS "ownerLogo"
       FROM collections c
       LEFT JOIN "insightsSsoUsers" u ON u.id = c."ssoUserId"
       WHERE c.slug = $1 AND c."deletedAt" IS NULL
         AND (c."isPrivate" = false OR c."ssoUserId" = $2)`,
      [slug, ssoUserId ?? null],
    );

    if (collectionResult.rows.length === 0) {
      return null;
    }

    const collection = collectionResult.rows[0];

    const [projectsResult, reposResult, likeCountResult] = await Promise.all([
      this.pool.query(
        `SELECT cip."insightsProjectId", cip.starred,
                ip.name, ip.slug, ip."logoUrl"
         FROM "collectionsInsightsProjects" cip
         JOIN "insightsProjects" ip ON ip.id = cip."insightsProjectId" AND ip.enabled = true
         WHERE cip."collectionId" = $1 AND cip."deletedAt" IS NULL`,
        [collection.id],
      ),
      this.pool.query(
        `SELECT r.url FROM "collectionsRepositories" cr
         JOIN repositories r ON r.id = cr."repoId" AND r."deletedAt" IS NULL
         WHERE cr."collectionId" = $1 AND cr."deletedAt" IS NULL`,
        [collection.id],
      ),
      this.pool.query(
        `SELECT COUNT(*)::int AS "likeCount"
         FROM "collectionLikes"
         WHERE "collectionId" = $1 AND "deletedAt" IS NULL`,
        [collection.id],
      ),
    ]);

    const allProjects = projectsResult.rows;
    const allRepos = reposResult.rows.map((r: { url: string }) => r.url);
    const starredProjects = allProjects.filter((r: { starred: boolean }) => r.starred);
    const featured =
      starredProjects.length > 0
        ? starredProjects
        : [...allProjects].sort((a, b) => a.name.localeCompare(b.name));

    const { ssoUserId: owner, ownerName, ownerLogo, ...rest } = collection;

    return {
      ...rest,
      isCommunity: owner != null,
      isOwner: ssoUserId != null && owner === ssoUserId,
      projectCount: allProjects.length,
      repositoryCount: allRepos.length,
      repositoryUrls: allRepos,
      featuredProjects: featured
        .slice(0, 5)
        .map((r: { name: string; slug: string; logoUrl: string }) => ({
          name: r.name,
          slug: r.slug,
          logo: r.logoUrl,
        })),
      owner: ownerName
        ? {
            name: ownerName,
            logo: ownerLogo || '',
          }
        : undefined,
      likeCount: likeCountResult.rows[0]?.likeCount || 0,
    };
  }

  async findBySsoUserId(
    ssoUserId: string,
    options?: { page?: number; pageSize?: number },
  ): Promise<{ data: CommunityCollection[]; total: number }> {
    const page = options?.page ?? 0;
    const pageSize = options?.pageSize ?? 10;
    const offset = page * pageSize;

    const [collectionsResult, countResult] = await Promise.all([
      this.pool.query(
        `SELECT * FROM collections WHERE "ssoUserId" = $1 AND "deletedAt" IS NULL ORDER BY "createdAt" DESC LIMIT $2 OFFSET $3`,
        [ssoUserId, pageSize, offset],
      ),
      this.pool.query(
        `SELECT COUNT(*)::int as total FROM collections WHERE "ssoUserId" = $1 AND "deletedAt" IS NULL`,
        [ssoUserId],
      ),
    ]);

    const total = countResult.rows[0]?.total || 0;

    if (collectionsResult.rows.length === 0) {
      return { data: [], total };
    }

    const collectionIds = collectionsResult.rows.map((r: { id: string }) => r.id);
    const summaries = await fetchCollectionSummaries(this.pool, collectionIds, {
      enabledProjectsOnly: true,
      preferStarred: true,
    });

    return {
      data: collectionsResult.rows.map((c: CommunityCollection) => {
        return { ...c, ...summaries.get(c.id)! };
      }),
      total,
    };
  }

  async findPublicSlugs(): Promise<string[]> {
    const result = await this.pool.query<{ slug: string }>(
      `SELECT c.slug FROM collections c
       WHERE c."deletedAt" IS NULL AND c."isPrivate" = false
       ORDER BY c.slug`,
    );
    return result.rows.map((row) => row.slug);
  }

  async isVisibleBySlug(slug: string, ssoUserId?: string | null): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM collections c
       WHERE c.slug = $1 AND c."deletedAt" IS NULL
         AND (c."isPrivate" = false OR c."ssoUserId" = $2)
       LIMIT 1`,
      [slug, ssoUserId ?? null],
    );
    return result.rows.length > 0;
  }

  async isVisibleById(id: string, ssoUserId?: string | null): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM collections c
       WHERE c.id = $1 AND c."deletedAt" IS NULL
         AND (c."isPrivate" = false OR c."ssoUserId" = $2)
       LIMIT 1`,
      [id, ssoUserId ?? null],
    );
    return result.rows.length > 0;
  }

  async findProjectIdsBySlug(
    slug: string,
    ssoUserId?: string | null,
  ): Promise<{ collectionId: string; projectIds: string[]; repositoryUrls: string[] } | null> {
    const collectionResult = await this.pool.query(
      `SELECT c.id FROM collections c
       WHERE c.slug = $1 AND c."deletedAt" IS NULL
         AND (c."isPrivate" = false OR c."ssoUserId" = $2)`,
      [slug, ssoUserId ?? null],
    );

    if (collectionResult.rows.length === 0) {
      return null;
    }

    const collectionId = collectionResult.rows[0].id;

    const [projectsResult, reposResult] = await Promise.all([
      this.pool.query(
        `SELECT cip."insightsProjectId" FROM "collectionsInsightsProjects" cip
         JOIN "insightsProjects" ip ON ip.id = cip."insightsProjectId" AND ip.enabled = true
         WHERE cip."collectionId" = $1 AND cip."deletedAt" IS NULL`,
        [collectionId],
      ),
      this.pool.query(
        `SELECT r.url FROM "collectionsRepositories" cr
         JOIN repositories r ON r.id = cr."repoId" AND r."deletedAt" IS NULL
         WHERE cr."collectionId" = $1 AND cr."deletedAt" IS NULL`,
        [collectionId],
      ),
    ]);

    return {
      collectionId,
      projectIds: projectsResult.rows.map(
        (r: { insightsProjectId: string }) => r.insightsProjectId,
      ),
      repositoryUrls: reposResult.rows.map((r: { url: string }) => r.url),
    };
  }

  // Curated collections are public, so reserving their names reveals nothing.
  private async assertNameNotCurated(client: PoolClient, name: string): Promise<void> {
    const result = await client.query(
      `SELECT 1 FROM collections
       WHERE name = $1 AND "ssoUserId" IS NULL AND "deletedAt" IS NULL
       LIMIT 1`,
      [name],
    );
    if (result.rows.length > 0) {
      throw createError({
        statusCode: 409,
        statusMessage: 'A collection with this name already exists',
      });
    }
  }

  // Community slugs always get a random suffix, so the slug never depends on other users' collections.
  private async insertWithRandomSlug(
    client: PoolClient,
    input: CreateCommunityCollectionInput,
  ): Promise<string> {
    for (let attempt = 1; attempt <= MAX_SLUG_ATTEMPTS; attempt++) {
      const slug = [generateSlug(input.name), randomBytes(3).toString('hex')]
        .filter(Boolean)
        .join('-');
      await client.query('SAVEPOINT collection_slug');
      try {
        // Deleted rows count too: Tinybird keeps mapping a freed slug.
        const result = await client.query(
          `
          INSERT INTO collections (name, description, slug, "isPrivate", "ssoUserId", starred)
          SELECT $1, $2, $3, $4, $5, false
          WHERE NOT EXISTS (SELECT 1 FROM collections WHERE slug = $3)
          RETURNING id
        `,
          [input.name, input.description ?? null, slug, input.isPrivate ?? false, input.ssoUserId],
        );
        await client.query('RELEASE SAVEPOINT collection_slug');
        if (result.rows.length > 0) return result.rows[0].id;
      } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT collection_slug');
        if ((error as { constraint?: string })?.constraint !== SLUG_UNIQUE_INDEX) throw error;
      }
    }
    throw createError({ statusCode: 500, statusMessage: 'Could not allocate a collection slug' });
  }

  // Unlocked read of the owner's row, so slow work can run before update() takes the lock.
  async findOwnedState(id: string, ssoUserId: string): Promise<LockedCollectionState> {
    return this.validateOwnership(this.pool, id, ssoUserId, false);
  }

  private async validateOwnership(
    client: PoolClient | Pool,
    collectionId: string,
    ssoUserId: string,
    lock = true,
  ): Promise<LockedCollectionState> {
    const result = await client.query(
      `SELECT "ssoUserId", name, description, "isPrivate" FROM collections WHERE id = $1 AND "deletedAt" IS NULL${lock ? ' FOR NO KEY UPDATE' : ''}`,
      [collectionId],
    );

    if (result.rows.length === 0) {
      throw createError({ statusCode: 404, statusMessage: 'Collection not found' });
    }

    if (result.rows[0].ssoUserId !== ssoUserId) {
      throw createError({ statusCode: 403, statusMessage: 'Forbidden' });
    }

    return result.rows[0];
  }

  private async connectProjects(
    client: PoolClient,
    collectionId: string,
    insightsProjectIds: string[],
  ): Promise<void> {
    // Deduplicate project IDs to avoid unique constraint violations
    const uniqueIds = [...new Set(insightsProjectIds)];
    if (uniqueIds.length === 0) return;

    await this.assertProjectsExist(client, uniqueIds);
    await this.insertProjects(client, collectionId, uniqueIds);
  }

  private async assertProjectsExist(client: PoolClient, uniqueIds: string[]): Promise<void> {
    // Validate that all project IDs exist in the insightsProjects table
    const projectResult = await client.query(
      `SELECT id FROM "insightsProjects" WHERE id = ANY($1) AND "deletedAt" IS NULL`,
      [uniqueIds],
    );

    const foundIds = new Set(projectResult.rows.map((r: { id: string }) => r.id));
    if (foundIds.size === 0) {
      throw createError({
        statusCode: 400,
        statusMessage: 'None of the provided project IDs were found',
      });
    }

    const notFound = uniqueIds.filter((id) => !foundIds.has(id));
    if (notFound.length > 0) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Some project IDs were not found',
        data: {
          notFoundIds: notFound,
          notFoundCount: notFound.length,
        },
      });
    }
  }

  private async insertProjects(
    client: PoolClient,
    collectionId: string,
    projectIds: string[],
  ): Promise<void> {
    if (projectIds.length === 0) return;

    const values = projectIds.map((_, i) => `($1, $${i + 2}, false)`).join(', ');

    await client.query(
      `INSERT INTO "collectionsInsightsProjects" ("collectionId", "insightsProjectId", starred) VALUES ${values}`,
      [collectionId, ...projectIds],
    );
  }

  // Brings back the latest soft-deleted row per item instead of inserting a new one.
  private async reviveMembers(
    client: PoolClient,
    table: 'collectionsInsightsProjects' | 'collectionsRepositories',
    column: 'insightsProjectId' | 'repoId',
    collectionId: string,
    ids: string[],
  ): Promise<Set<string>> {
    if (ids.length === 0) return new Set();

    const result = await client.query(
      `UPDATE "${table}" SET "deletedAt" = NULL, "updatedAt" = NOW()
       WHERE id IN (
         SELECT DISTINCT ON ("${column}") id FROM "${table}"
         WHERE "collectionId" = $1 AND "${column}" = ANY($2) AND "deletedAt" IS NOT NULL
         ORDER BY "${column}", "deletedAt" DESC
       )
       RETURNING "${column}"`,
      [collectionId, ids],
    );
    return new Set(result.rows.map((r: Record<string, string>) => r[column]));
  }

  private async disconnectProjects(client: PoolClient, collectionId: string): Promise<void> {
    await client.query(
      `UPDATE "collectionsInsightsProjects" SET "deletedAt" = NOW(), "updatedAt" = NOW() WHERE "collectionId" = $1 AND "deletedAt" IS NULL`,
      [collectionId],
    );
  }

  private async connectRepositories(
    client: PoolClient,
    collectionId: string,
    repositoryUrls: string[],
  ): Promise<void> {
    await this.insertRepositories(
      client,
      collectionId,
      await this.resolveRepositoryIds(client, repositoryUrls),
    );
  }

  private async insertRepositories(
    client: PoolClient,
    collectionId: string,
    repoIds: string[],
  ): Promise<void> {
    if (repoIds.length === 0) return;

    const values = repoIds.map((_, i) => `($1, $${i + 2})`).join(', ');

    await client.query(
      `INSERT INTO "collectionsRepositories" ("collectionId", "repoId") VALUES ${values}`,
      [collectionId, ...repoIds],
    );
  }

  private async resolveRepositoryIds(
    client: PoolClient,
    repositoryUrls: string[],
  ): Promise<string[]> {
    const uniqueUrls = [...new Set(repositoryUrls)];
    if (uniqueUrls.length === 0) return [];

    // Look up repository IDs by URL
    const repoResult = await client.query(
      `SELECT id, url FROM repositories WHERE url = ANY($1) AND "deletedAt" IS NULL`,
      [uniqueUrls],
    );

    if (repoResult.rows.length === 0) {
      throw createError({
        statusCode: 400,
        statusMessage: 'None of the provided repository URLs were found',
      });
    }

    const foundUrls = new Set(repoResult.rows.map((r: { url: string }) => r.url));
    const notFound = uniqueUrls.filter((url) => !foundUrls.has(url));
    if (notFound.length > 0) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Some repository URLs were not found',
        data: {
          notFoundUrls: notFound,
          notFoundCount: notFound.length,
        },
      });
    }

    // Deduplicate repoIds in case different URLs resolve to the same repo
    return [...new Set(repoResult.rows.map((r: { id: string }) => r.id))];
  }

  // Updates touch only the rows that changed, so repeating an update writes nothing.
  private async syncProjects(
    client: PoolClient,
    collectionId: string,
    insightsProjectIds: string[],
  ): Promise<void> {
    const wanted = [...new Set(insightsProjectIds)];
    await client.query(
      `UPDATE "collectionsInsightsProjects" SET "deletedAt" = NOW(), "updatedAt" = NOW()
       WHERE "collectionId" = $1 AND "deletedAt" IS NULL AND NOT ("insightsProjectId" = ANY($2))`,
      [collectionId, wanted],
    );
    const active = await client.query(
      `SELECT "insightsProjectId" FROM "collectionsInsightsProjects" WHERE "collectionId" = $1 AND "deletedAt" IS NULL`,
      [collectionId],
    );
    const kept = new Set(
      active.rows.map((r: { insightsProjectId: string }) => r.insightsProjectId),
    );
    const added = wanted.filter((id) => !kept.has(id));
    if (added.length === 0) return;

    await this.assertProjectsExist(client, added);
    const revived = await this.reviveMembers(
      client,
      'collectionsInsightsProjects',
      'insightsProjectId',
      collectionId,
      added,
    );
    await this.insertProjects(
      client,
      collectionId,
      added.filter((id) => !revived.has(id)),
    );
  }

  private async syncRepositories(
    client: PoolClient,
    collectionId: string,
    repositoryUrls: string[],
  ): Promise<void> {
    const wanted = await this.resolveRepositoryIds(client, repositoryUrls);
    await client.query(
      `UPDATE "collectionsRepositories" SET "deletedAt" = NOW(), "updatedAt" = NOW()
       WHERE "collectionId" = $1 AND "deletedAt" IS NULL AND NOT ("repoId" = ANY($2))`,
      [collectionId, wanted],
    );
    const active = await client.query(
      `SELECT "repoId" FROM "collectionsRepositories" WHERE "collectionId" = $1 AND "deletedAt" IS NULL`,
      [collectionId],
    );
    const kept = new Set(active.rows.map((r: { repoId: string }) => r.repoId));
    const added = wanted.filter((id) => !kept.has(id));
    const revived = await this.reviveMembers(
      client,
      'collectionsRepositories',
      'repoId',
      collectionId,
      added,
    );
    await this.insertRepositories(
      client,
      collectionId,
      added.filter((id) => !revived.has(id)),
    );
  }

  private async disconnectRepositories(client: PoolClient, collectionId: string): Promise<void> {
    await client.query(
      `UPDATE "collectionsRepositories" SET "deletedAt" = NOW(), "updatedAt" = NOW() WHERE "collectionId" = $1 AND "deletedAt" IS NULL`,
      [collectionId],
    );
  }

  private handlePgError(error: unknown): void {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code: string }).code === '23505'
    ) {
      throw createError({
        statusCode: 409,
        statusMessage: 'A collection with this name already exists',
      });
    }
  }
}
