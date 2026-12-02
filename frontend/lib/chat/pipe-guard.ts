// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { ofetch } from 'ofetch';

// Project metric endpoints the copilot may call, each with the query parameters it declares.
// The copilot token also reads server-only and cross-project pipes, which are left out on purpose.
const COPILOT_PIPE_PARAMS: Record<string, string[]> = {
  active_contributors: [
    'project',
    'activity_type',
    'activity_types',
    'bucketId',
    'collectionSlug',
    'endDate',
    'granularity',
    'includeCodeContributions',
    'includeCollaborations',
    'includeOtherContributions',
    'platform',
    'repos',
    'startDate',
  ],
  active_days: [
    'project',
    'activity_type',
    'activity_types',
    'bucketId',
    'collectionSlug',
    'endDate',
    'granularity',
    'includeCodeContributions',
    'includeCollaborations',
    'includeOtherContributions',
    'platform',
    'repos',
    'startDate',
  ],
  active_organizations: [
    'project',
    'activity_type',
    'activity_types',
    'bucketId',
    'collectionSlug',
    'endDate',
    'granularity',
    'includeCodeContributions',
    'includeCollaborations',
    'includeOtherContributions',
    'platform',
    'repos',
    'startDate',
  ],
  activities_count: [
    'project',
    'activity_type',
    'activity_types',
    'bucketId',
    'collectionSlug',
    'endDate',
    'granularity',
    'includeCodeContributions',
    'includeCollaborations',
    'includeOtherContributions',
    'platform',
    'repos',
    'startDate',
  ],
  activities_cumulative_count: ['granularity'],
  activity_heatmap_by_weekday_and_2hours_blocks: [
    'project',
    'collectionSlug',
    'endDate',
    'repos',
    'startDate',
  ],
  contributor_retention: [
    'project',
    'activity_type',
    'activity_types',
    'bucketId',
    'collectionSlug',
    'endDate',
    'granularity',
    'includeCodeContributions',
    'includeCollaborations',
    'includeOtherContributions',
    'platform',
    'repos',
    'startDate',
  ],
  contributors_geo_distribution: [
    'project',
    'activity_type',
    'activity_types',
    'bucketId',
    'collectionSlug',
    'endDate',
    'granularity',
    'includeCodeContributions',
    'includeCollaborations',
    'includeOtherContributions',
    'platform',
    'repos',
    'startDate',
  ],
  issues_average_resolve_velocity: [
    'project',
    'collectionSlug',
    'endDate',
    'excluded',
    'repos',
    'startDate',
  ],
  median_time_to_close: [
    'project',
    'collectionSlug',
    'endDate',
    'excluded',
    'granularity',
    'platform',
    'repos',
    'startDate',
  ],
  median_time_to_review: [
    'project',
    'collectionSlug',
    'endDate',
    'excluded',
    'granularity',
    'platform',
    'repos',
    'startDate',
  ],
  organization_dependency: [
    'project',
    'activity_type',
    'activity_types',
    'bucketId',
    'collectionSlug',
    'count',
    'endDate',
    'includeCodeContributions',
    'includeCollaborations',
    'includeOtherContributions',
    'limit',
    'offset',
    'platform',
    'repos',
    'startDate',
  ],
  organization_retention: [
    'project',
    'activity_type',
    'activity_types',
    'bucketId',
    'collectionSlug',
    'endDate',
    'granularity',
    'includeCodeContributions',
    'includeCollaborations',
    'includeOtherContributions',
    'platform',
    'repos',
    'startDate',
  ],
  organizations_geo_distribution: [
    'project',
    'activity_type',
    'activity_types',
    'bucketId',
    'collectionSlug',
    'endDate',
    'granularity',
    'includeCodeContributions',
    'includeCollaborations',
    'includeOtherContributions',
    'platform',
    'repos',
    'startDate',
  ],
  organizations_leaderboard: [
    'project',
    'activity_type',
    'activity_types',
    'bucketId',
    'collectionSlug',
    'count',
    'endDate',
    'includeCodeContributions',
    'includeCollaborations',
    'includeOtherContributions',
    'limit',
    'offset',
    'platform',
    'repos',
    'startDate',
  ],
  package_metrics: [
    'project',
    'collectionSlug',
    'ecosystem',
    'endDate',
    'granularity',
    'name',
    'repos',
    'startDate',
  ],
  packages: ['project', 'collectionSlug', 'repos', 'search'],
  patchsets_per_review: [
    'project',
    'collectionSlug',
    'dataType',
    'dataType_val',
    'endDate',
    'excluded',
    'granularity',
    'repos',
    'startDate',
  ],
  pull_requests_average_resolve_velocity: [
    'project',
    'collectionSlug',
    'endDate',
    'excluded',
    'repos',
    'startDate',
  ],
  pull_requests_average_time_to_first_review: [
    'project',
    'collectionSlug',
    'endDate',
    'excluded',
    'granularity',
    'repos',
    'startDate',
  ],
  pull_requests_average_time_to_merge: [
    'project',
    'collectionSlug',
    'endDate',
    'excluded',
    'granularity',
    'repos',
    'startDate',
  ],
  pull_requests_merge_lead_time: [
    'project',
    'collectionSlug',
    'endDate',
    'excluded',
    'repos',
    'startDate',
  ],
  pull_requests_review_time_by_size: [
    'project',
    'collectionSlug',
    'endDate',
    'excluded',
    'repos',
    'startDate',
  ],
  review_efficiency: [
    'project',
    'collectionSlug',
    'endDate',
    'excluded',
    'granularity',
    'platform',
    'repos',
    'startDate',
  ],
  search_volume: ['project', 'collectionSlug', 'endDate', 'repos', 'startDate'],
  security_and_best_practices: ['project', 'repos'],
};

export const COPILOT_PIPES = Object.keys(COPILOT_PIPE_PARAMS);

export const COPILOT_PIPE_ROW_LIMIT = 1000;
export const COPILOT_PIPE_TIMEOUT_MS = 30_000;

// Scope values only the server sets: the chat's own project, never another project or a collection.
const SERVER_OWNED = new Set(['project', 'bucketId', 'collectionSlug']);

export class CopilotPipeRejectedError extends Error {}

const reject = (reason: string): never => {
  throw new CopilotPipeRejectedError(`Pipe rejected: ${reason}`);
};

export interface CopilotPipeScope {
  project: string;
  bucketId?: number | null;
}

const paramValue = (value: unknown): string | null => {
  if (typeof value === 'string') return value || null;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value) && value.every((v) => ['string', 'number'].includes(typeof v))) {
    return value.length ? value.join(',') : null;
  }
  return null;
};

export function assertCopilotPipe(name: unknown): asserts name is string {
  if (typeof name !== 'string' || !Object.hasOwn(COPILOT_PIPE_PARAMS, name)) {
    reject(`${String(name)} is not an allowed pipe (allowed: ${COPILOT_PIPES.join(', ')})`);
  }
}

/**
 * Keeps only parameters the pipe declares, which excludes Tinybird options such as q,
 * and sets the project, bucket and collection scope from the server.
 */
export function buildCopilotPipeParams(
  name: unknown,
  inputs: unknown,
  scope: CopilotPipeScope,
): Record<string, string> {
  assertCopilotPipe(name);
  const declared = new Set(COPILOT_PIPE_PARAMS[name]);
  const params: Record<string, string> = {};
  if (inputs && typeof inputs === 'object') {
    for (const [key, value] of Object.entries(inputs)) {
      if (!declared.has(key) || SERVER_OWNED.has(key)) continue;
      const text = paramValue(value);
      if (text !== null) params[key] = text;
    }
  }
  if (declared.has('project')) params.project = scope.project;
  if (scope.bucketId && declared.has('bucketId')) params.bucketId = String(scope.bucketId);
  return params;
}

export async function fetchCopilotPipe(
  name: string,
  inputs: unknown,
  scope: CopilotPipeScope,
): Promise<Record<string, unknown>[]> {
  const params = buildCopilotPipeParams(name, inputs, scope);
  const token =
    process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN ||
    reject('Tinybird token is not defined');
  const baseUrl = process.env.NUXT_TINYBIRD_BASE_URL || 'https://api.us-west-2.aws.tinybird.co';
  const response = await ofetch<{ data?: Record<string, unknown>[] }>(
    `${baseUrl}/v0/pipes/${encodeURIComponent(name)}.json`,
    {
      query: params,
      headers: { Authorization: `Bearer ${token}` },
      timeout: COPILOT_PIPE_TIMEOUT_MS,
    },
  );
  return (response.data ?? []).slice(0, COPILOT_PIPE_ROW_LIMIT);
}
