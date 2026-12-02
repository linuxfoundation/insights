// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { ofetch } from 'ofetch';

// Project metric endpoints the copilot may call; the token also reads server-only and
// cross-project pipes, which are left out on purpose.
export const COPILOT_PIPES = [
  'active_contributors',
  'active_days',
  'active_organizations',
  'activities_count',
  'activities_cumulative_count',
  'activity_heatmap_by_weekday_and_2hours_blocks',
  'contributor_retention',
  'contributors_geo_distribution',
  'issues_average_resolve_velocity',
  'median_time_to_close',
  'median_time_to_review',
  'organization_dependency',
  'organization_retention',
  'organizations_geo_distribution',
  'organizations_leaderboard',
  'package_metrics',
  'packages',
  'patchsets_per_review',
  'pull_requests_average_resolve_velocity',
  'pull_requests_average_time_to_first_review',
  'pull_requests_average_time_to_merge',
  'pull_requests_merge_lead_time',
  'pull_requests_review_time_by_size',
  'review_efficiency',
  'search_volume',
  'security_and_best_practices',
];

// Filters the model may set; pipes inherit most of them from shared nodes, so this is one list.
const MODEL_PARAMS = new Set([
  'repos',
  'startDate',
  'endDate',
  'platform',
  'granularity',
  'onlyContributions',
  'activity_type',
  'activity_types',
  'includeCodeContributions',
  'includeCollaborations',
  'includeOtherContributions',
  'excluded',
  'search',
  'name',
  'ecosystem',
  'dataType',
  'dataType_val',
  'count',
  'limit',
  'offset',
]);
const ROW_COUNT_PARAMS = new Set(['limit']);

export const COPILOT_PIPE_ROW_LIMIT = 1000;
export const COPILOT_PIPE_TIMEOUT_MS = 30_000;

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
  if (typeof name !== 'string' || !COPILOT_PIPES.includes(name)) {
    reject(`${String(name)} is not an allowed pipe (allowed: ${COPILOT_PIPES.join(', ')})`);
  }
}

/**
 * Keeps only allow-listed filters, so Tinybird options such as q and any collection scope are
 * dropped, and sets project and bucketId from the server.
 */
export function buildCopilotPipeParams(
  name: unknown,
  inputs: unknown,
  scope: CopilotPipeScope,
): Record<string, string> {
  assertCopilotPipe(name);
  const params: Record<string, string> = {};
  if (inputs && typeof inputs === 'object') {
    for (const [key, value] of Object.entries(inputs)) {
      if (!MODEL_PARAMS.has(key)) continue;
      const text = paramValue(value);
      if (text === null) continue;
      if (ROW_COUNT_PARAMS.has(key)) {
        const n = Number(text);
        if (Number.isInteger(n) && n > 0) params[key] = String(Math.min(n, COPILOT_PIPE_ROW_LIMIT));
      } else {
        params[key] = text;
      }
    }
  }
  params.project = scope.project;
  if (scope.bucketId != null) params.bucketId = String(scope.bucketId);
  return params;
}

export async function fetchCopilotPipe(
  name: string,
  inputs: unknown,
  scope: CopilotPipeScope,
  signal?: AbortSignal,
): Promise<Record<string, unknown>[]> {
  const params = buildCopilotPipeParams(name, inputs, scope);
  const token = process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN;
  if (!token) throw new Error('Tinybird token is not defined');
  const baseUrl = process.env.NUXT_TINYBIRD_BASE_URL || 'https://api.us-west-2.aws.tinybird.co';
  const response = await ofetch<{ data?: Record<string, unknown>[] }>(
    `${baseUrl}/v0/pipes/${encodeURIComponent(name)}.json`,
    {
      query: params,
      headers: { Authorization: `Bearer ${token}` },
      timeout: COPILOT_PIPE_TIMEOUT_MS,
      // ofetch ignores timeout when given a signal, so the deadline rides on the signal too.
      signal: signal && AbortSignal.any([signal, AbortSignal.timeout(COPILOT_PIPE_TIMEOUT_MS)]),
    },
  );
  return (response.data ?? []).slice(0, COPILOT_PIPE_ROW_LIMIT);
}
