// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { getRepoNameFromUrl, getRepoSlugFromName } from '~~/server/helpers/repository.helpers';
import { getBooleanQueryParam } from '~~/server/utils/common';
import type {
  SearchCollection,
  SearchOrganization,
  SearchProject,
  SearchRepository,
} from '~~/types/search';

export interface SearchResponse {
  id: string;
  type: 'project' | 'repository' | 'collection' | 'organization';
  slug: string;
  logo: string | null;
  projectSlug: string | null;
  name: string | null;
  archived: boolean | null;
  excluded: boolean | null;
  status: string;
  url?: string;
}

/**
 * API Endpoint: /api/search
 * Method: GET
 * Description: Searches for collections, projects, repositories, and organizations based on the provided query.
 *
 * Query Parameters:
 * - query (string, optional): The search term to query collections, projects, repositories, and organizations.
 * - limit (number, optional): The maximum number of results to return (default: 10).
 * - projectLimit (number, optional): How many projects to return, 10 to 100 (default: 10).
 * - excludeFoundationProjects (boolean, optional): Drops projects named exactly like a foundation
 *   collection that groups more than one other project (default: false). Used by the Wrapped search.
 *
 * Response:
 * - projects (Array<SearchResponse>): A list of search results of type "project".
 * - repositories (Array<SearchResponse>): A list of search results of type "repository".
 * - collections (Array<SearchResponse>): A list of search results of type "collection".
 * - organizations (Array<SearchResponse>): A list of search results of type "organization".
 * - hasMoreProjects (boolean): Whether more projects match than projectLimit.
 *
 * Search Response Object (SearchResponse):
 * - type (string): The type identifier for the search result (e.g., "project", "repository", "collection", "organization").
 * - slug (string): A unique slug identifier for the search result.
 * - logo (string | null): The logo URL associated with the search result, or null if unavailable.
 * - projectSlug (string | null): The project slug associated with the result, or null if absent.
 * - name (string | null): The name or title of the search result, or null if not provided.
 *
 * Errors:
 * - 503: The search backend failed; nothing is cached.
 */
export default defineEventHandler(async (event) => {
  const query: Record<string, string | number> = getQuery(event);
  const searchQuery = query?.query || '';
  const excludeFoundationProjects = getBooleanQueryParam(query, 'excludeFoundationProjects', false);

  const projects: SearchProject[] = [];
  const repositories: SearchRepository[] = [];
  const collections: SearchCollection[] = [];
  const organizations: SearchOrganization[] = [];

  const limit: number = 10;
  const requestedProjectLimit = Math.floor(Number(query?.projectLimit)) || limit;
  const maxProjectLimit = 100;
  const projectLimit = Math.min(Math.max(requestedProjectLimit, limit), maxProjectLimit);

  try {
    const res = await fetchFromTinybird<SearchResponse[]>(
      '/v0/pipes/search_collections_projects_repos.json',
      {
        limit,
        // One extra row tells us whether to offer more projects.
        projectLimit: projectLimit + 1,
        search: searchQuery,
        ...(excludeFoundationProjects && { excludeFoundationProjects }),
      },
    );

    if (res.data?.length > 0) {
      res.data.forEach((item) => {
        if (item.type === 'project') {
          projects.push({
            id: item.id,
            name: item.name as string,
            slug: item.slug,
            logo: item.logo,
            status: item.status,
          });
        } else if (item.type === 'repository') {
          const name = getRepoNameFromUrl(item.slug);
          const slug = getRepoSlugFromName(name);
          repositories.push({
            slug,
            name,
            archived: item.archived || false,
            excluded: item.excluded || false,
            projectSlug: item.projectSlug || '',
            url: item.slug, // from tinybird slug contains the url
          });
        } else if (item.type === 'collection') {
          collections.push({
            slug: item.slug,
            name: item.name || '',
          });
        } else if (item.type === 'organization') {
          organizations.push({
            slug: item.slug,
            name: item.name || '',
            logo: item.logo,
          });
        }
      });
    }

    return {
      projects: projects.slice(0, projectLimit),
      hasMoreProjects: projects.length > projectLimit && projectLimit < maxProjectLimit,
      repositories,
      collections,
      organizations,
    };
  } catch (error) {
    console.error('Error fetching search results:', error);
    // An error status keeps the failure out of the 24h route cache; empty arrays would be stored.
    throw createError({ statusCode: 503, statusMessage: 'Search is temporarily unavailable' });
  }
});
