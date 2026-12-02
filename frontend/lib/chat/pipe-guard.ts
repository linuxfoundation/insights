// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { ofetch } from 'ofetch';

// Project metric endpoints the copilot may call; the token also reads a few server-only pipes.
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

export const COPILOT_PIPE_ROW_LIMIT = 1000;
export const COPILOT_PIPE_TIMEOUT_MS = 30_000;

// Tinybird options, never pipe inputs.
const TINYBIRD_OPTIONS = new Set(['q', 'token', 'format']);
// Scope values only the server sets: the chat's own project, never another project or a collection.
const SERVER_OWNED = new Set(['project', 'bucketId', 'collectionSlug']);
const PARAMS_TTL_MS = 10 * 60 * 1000;

export class CopilotPipeRejectedError extends Error {}

const reject = (reason: string): never => {
  throw new CopilotPipeRejectedError(`Pipe rejected: ${reason}`);
};

interface OpenApiDocument {
  paths?: Record<string, { get?: { parameters?: Array<{ name?: string; in?: string }> } }>;
}

let paramsCache: { at: number; params: Promise<Map<string, Set<string>>> } | null = null;

const tinybirdBaseUrl = () =>
  process.env.NUXT_TINYBIRD_BASE_URL || 'https://api.us-west-2.aws.tinybird.co';

const copilotToken = () =>
  process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN || reject('Tinybird token is not defined');

// Query parameters each endpoint declares, as Tinybird publishes them for the copilot token.
const loadPipeParams = async (): Promise<Map<string, Set<string>>> => {
  const doc = await ofetch<OpenApiDocument>(`${tinybirdBaseUrl()}/v0/pipes/openapi.json`, {
    headers: { Authorization: `Bearer ${copilotToken()}` },
    timeout: COPILOT_PIPE_TIMEOUT_MS,
  });
  const params = new Map<string, Set<string>>();
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    const name = /^\/pipes\/([A-Za-z0-9_]+)\.\{format\}$/.exec(path)?.[1];
    if (!name || !COPILOT_PIPES.includes(name)) continue;
    const declared = (item.get?.parameters ?? [])
      .filter((p) => p.in === 'query' && p.name && !TINYBIRD_OPTIONS.has(p.name))
      .map((p) => p.name!);
    params.set(name, new Set(declared));
  }
  return params;
};

const getPipeParams = (): Promise<Map<string, Set<string>>> => {
  if (!paramsCache || Date.now() - paramsCache.at > PARAMS_TTL_MS) {
    const params = loadPipeParams();
    params.catch(() => {
      paramsCache = null;
    });
    paramsCache = { at: Date.now(), params };
  }
  return paramsCache.params;
};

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

export interface CopilotPipeScope {
  project: string;
  bucketId?: number | null;
}

/**
 * Keeps only parameters the pipe declares, drops Tinybird options such as q,
 * and sets the project, bucket and collection scope from the server.
 */
export async function buildCopilotPipeParams(
  name: string,
  inputs: unknown,
  scope: CopilotPipeScope,
): Promise<Record<string, string>> {
  assertCopilotPipe(name);
  const declared = (await getPipeParams()).get(name) ?? reject(`${name} is not available`);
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
  const params = await buildCopilotPipeParams(name, inputs, scope);
  const response = await ofetch<{ data?: Record<string, unknown>[] }>(
    `${tinybirdBaseUrl()}/v0/pipes/${encodeURIComponent(name)}.json`,
    {
      query: params,
      headers: { Authorization: `Bearer ${copilotToken()}` },
      timeout: COPILOT_PIPE_TIMEOUT_MS,
    },
  );
  return (response.data ?? []).slice(0, COPILOT_PIPE_ROW_LIMIT);
}

export const resetCopilotPipeParamsCache = () => {
  paramsCache = null;
};
