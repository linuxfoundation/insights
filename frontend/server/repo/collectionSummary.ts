// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { Pool } from 'pg';

export interface CollectionSummary {
  projectCount: number;
  repositoryCount: number;
  featuredProjects: { name: string; slug: string; logo: string }[];
}

const FEATURED_LIMIT = 5;

/** Counts and up to 5 featured projects per collection, aggregated in SQL for list responses. */
export async function fetchCollectionSummaries(
  pool: Pool,
  collectionIds: string[],
  options: { enabledProjectsOnly: boolean; preferStarred: boolean },
): Promise<Map<string, CollectionSummary>> {
  const enabledFilter = options.enabledProjectsOnly ? 'AND ip.enabled = true' : '';
  // Starred projects are featured alone when a collection has any, otherwise all by name.
  const starredFilter = options.preferStarred ? 'WHERE NOT "hasStarred" OR starred' : '';

  const [projectsResult, reposResult] = await Promise.all([
    pool.query(
      `WITH projects AS (
         SELECT cip."collectionId", COALESCE(cip.starred, false) AS starred,
                ip.name, ip.slug, ip."logoUrl",
                COUNT(*) OVER (PARTITION BY cip."collectionId")::int AS "projectCount",
                BOOL_OR(COALESCE(cip.starred, false)) OVER (PARTITION BY cip."collectionId") AS "hasStarred"
         FROM "collectionsInsightsProjects" cip
         JOIN "insightsProjects" ip ON ip.id = cip."insightsProjectId" ${enabledFilter}
         WHERE cip."collectionId" = ANY($1) AND cip."deletedAt" IS NULL
       ), ranked AS (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY "collectionId" ORDER BY lower(name), name, slug) AS rn
         FROM projects
         ${starredFilter}
       )
       SELECT "collectionId", name, slug, "logoUrl", "projectCount"
       FROM ranked
       WHERE rn <= ${FEATURED_LIMIT}
       ORDER BY "collectionId", rn`,
      [collectionIds],
    ),
    pool.query(
      `SELECT cr."collectionId", COUNT(*)::int AS "repositoryCount"
       FROM "collectionsRepositories" cr
       JOIN repositories r ON r.id = cr."repoId" AND r."deletedAt" IS NULL
       WHERE cr."collectionId" = ANY($1) AND cr."deletedAt" IS NULL
       GROUP BY cr."collectionId"`,
      [collectionIds],
    ),
  ]);

  const summaries = new Map<string, CollectionSummary>(
    collectionIds.map((id) => [id, { projectCount: 0, repositoryCount: 0, featuredProjects: [] }]),
  );

  for (const row of projectsResult.rows) {
    const summary = summaries.get(row.collectionId)!;
    summary.projectCount = row.projectCount;
    summary.featuredProjects.push({ name: row.name, slug: row.slug, logo: row.logoUrl });
  }

  for (const row of reposResult.rows) {
    summaries.get(row.collectionId)!.repositoryCount = row.repositoryCount;
  }

  return summaries;
}
