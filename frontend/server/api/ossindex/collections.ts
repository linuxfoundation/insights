// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { parsePaginationQuery } from '~~/server/utils/pagination';
import type { Category } from '~~/types/category/category';
import type { OSSIndexCategoryDetails } from '~~/types/ossindex/category';
import type { OSSIndexCollectionTinybird } from '~~/types/ossindex/collection';

/**
 * API endpoint to fetch OSS Index collections from TinyBird
 *
 * @route GET /api/ossindex/collections
 * @param {string} [categorySlug] - filter by category slug
 * @returns {Promise<OSSIndexCategoryGroup[]>} Array of collections with top projects
 * @throws {Error} 500 error if TinyBird API request fails
 */
export default defineEventHandler(async (event): Promise<OSSIndexCategoryDetails | Error> => {
  const query = getQuery(event);
  const categorySlug: string = query?.categorySlug as string;
  const categoryGroupId: string = query?.categoryGroupId as string;
  // The category page omits pageSize to load the whole category, so only a given size is capped.
  const parsed = parsePaginationQuery(query, { defaultPageSize: 10, maxPageSize: 100 });
  const page = query?.page !== undefined ? parsed.page : undefined;
  const pageSize = query?.pageSize !== undefined ? parsed.pageSize : undefined;
  let sort: string = query?.sort as string;
  sort = ['totalContributors', 'softwareValue'].includes(sort) ? sort : 'totalContributors';

  try {
    let details: Category | undefined = undefined;
    if (categorySlug) {
      const resDetails = await fetchFromTinybird<Category[]>('/v0/pipes/category_list.json', {
        slug: categorySlug,
      });

      details = resDetails.data.at(0);

      if (!details) {
        throw createError({ statusCode: 404, statusMessage: 'Category not found' });
      }
    }

    const res = await fetchFromTinybird<OSSIndexCollectionTinybird[]>(
      '/v0/pipes/collections_oss_index.json',
      {
        categorySlug,
        categoryGroupId,
        orderBy: sort,
        page,
        pageSize,
      },
    );

    const collections = res.data.map((item) => ({
      ...item,
      topProjects: item.topProjects.map((project) => {
        const [id, count, name, logo, softwareValue, avgScore, , description, slug, status] =
          project;
        // v2 fields are the last four elements, so this read survives upstream dropping the v1 slot
        const [healthScoreV2, healthLabel, , healthMaxScore] = project.slice(-4);
        return {
          id: id as string,
          count: count as number,
          name: name as string,
          slug: slug as string,
          logo: logo as string,
          description: description as string,
          softwareValue: softwareValue as number,
          avgScore: avgScore as number,
          healthScoreV2: (healthScoreV2 ?? null) as number | null,
          healthLabel: (healthLabel ?? null) as string | null,
          healthMaxScore: (healthMaxScore ?? null) as number | null,
          status: status as string,
        };
      }),
    }));

    return {
      ...details,
      collections,
      page,
      pageSize,
    };
  } catch (error: unknown) {
    if (error && typeof error === 'object' && 'statusCode' in error) {
      throw error;
    }
    console.error('Error fetching oss index collection list from TinyBird:', error);
    throw createError({ statusCode: 500, statusMessage: 'Internal Server Error' });
  }
});
