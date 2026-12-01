// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { toHttpUrl } from '~/components/shared/utils/url';
import { fetchFromTinybird } from '~~/server/data/tinybird/tinybird';
import { getRepoNameFromUrl, getRepoSlugFromName } from '~~/server/helpers/repository.helpers';
import type {
  Project,
  ProjectRepository,
  ProjectRepositoryGroup,
  ProjectTinybird,
} from '~~/types/project';

/**
 * API Endpoint: /api/projects/{slug}
 * Method: GET
 * Description: Fetches details of a project by its slug, including associated repositories, contributors, and organizations data.
 *
 * Path Parameters:
 * - slug (string, required): The unique identifier of the project.
 *
 * Response:
 * - id (string): The unique identifier of the project.
 * - name (string): The name of the project.
 * - slug (string): The slug of the project.
 * - description (string): A brief description of the project.
 * - logo (string): URL to the logo of the project.
 * - contributorCount (number): The count of contributors involved in the project.
 * - organizationCount (number): The count of organizations associated with the project.
 * - repositories (Array<ProjectRepository>): List of associated repositories for the project.
 *
 * Repository Object (ProjectRepository):
 * - name (string): The name of the repository.
 * - url (string): The url of the repository.
 * - slug (string): The slug the repository.
 *
 * Errors:
 * - 404: Project not found.
 * - 500: Internal Server Error.
 */
export default defineEventHandler(async (event): Promise<Project | Error> => {
  const { slug } = event.context.params as Record<string, string>;
  try {
    const [res, repositoryGroups] = await Promise.all([
      fetchFromTinybird<ProjectTinybird[]>('/v0/pipes/projects_list.json', {
        slug,
        details: true,
      }),
      fetchFromTinybird<ProjectRepositoryGroup[]>('/v0/pipes/repository_groups_list.json', {
        project: slug,
      }),
    ]);
    if (!res.data || res.data.length === 0) {
      throw createError({ statusCode: 404, statusMessage: 'Project not found' });
    }
    const project: ProjectTinybird = res.data[0]!;

    const repoData: Record<string, Partial<ProjectRepository>> = project.repoData.reduce(
      (acc, repo) => {
        const [url, score, rank] = repo;
        acc[url] = {
          score: parseFloat(score),
          rank: parseInt(rank, 10),
        };
        return acc;
      },
      {} as Record<string, Partial<ProjectRepository>>,
    );

    const licensesByUrl: Record<string, string[]> = {};
    for (const [url, license] of project.repoLicenses || []) {
      if (!licensesByUrl[url]) licensesByUrl[url] = [];
      licensesByUrl[url].push(license);
    }

    const repositories = project.repositories.map((repoUrl) => {
      const name = getRepoNameFromUrl(repoUrl);
      const slug = getRepoSlugFromName(name);
      const details = repoData[repoUrl] || {};
      return {
        url: repoUrl,
        name,
        slug,
        score: details.score || 0,
        rank: details.rank || 0,
        licenses: licensesByUrl[repoUrl] || [],
      };
    });
    const projectLinks = (
      [
        ['Website', project.website],
        ['Linkedin', project.linkedin],
        ['Github', project.github],
        ['X', project.twitter],
      ] as const
    ).flatMap(([name, value]) => {
      const url = toHttpUrl(value);
      return url ? [{ name, url }] : [];
    });
    return {
      ...project,
      isLF: !!project.isLF,
      repositories,
      repositoryGroups: repositoryGroups.data || [],
      archivedRepositories: project.archivedRepositories || [],
      excludedRepositories: project.excludedRepositories || [],
      unavailableRepositories: project.unavailableRepositories || [],
      projectLinks,
      website: undefined,
      linkedin: undefined,
      github: undefined,
      twitter: undefined,
      firstCommitUrl: toHttpUrl(project.firstCommitUrl) ?? undefined,
      repoData: undefined,
      tags: project?.keywords || [],
      maturityStatus: project?.maturity || undefined,
    };
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'statusCode' in err) {
      const status = (err as { statusCode: number }).statusCode;
      // Re-throw 404 and 429 as-is without logging as error
      if (status === 404) {
        throw err;
      }
      if (status === 429) {
        console.warn(`Rate limited fetching project ${slug}`);
        throw err;
      }
    }
    console.error('Error fetching project:', err);
    throw createError({ statusCode: 500, statusMessage: 'Internal server error' });
  }
});
