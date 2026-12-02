// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { type Static, Type } from '@sinclair/typebox';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { fetchOptionalPipe, fetchPipe, type RequestLog } from '../clients/tinybird.js';
import { NotFoundError } from './errors.js';
import { isCalendarDay, toIsoUtc } from './period.js';
import { isCount, isString } from './security.js';

export const organizationsLeaderboardPath = '/v0/pipes/organizations_leaderboard.json';

export interface OrganizationRow {
  slug: string;
  logo: string;
  displayName: string;
  contributionCount: number;
  contributionPercentage: number;
}

export const isOrganizationRow = (row: OrganizationRow) =>
  typeof row.slug === 'string' &&
  typeof row.logo === 'string' &&
  typeof row.displayName === 'string' &&
  Number.isSafeInteger(row.contributionCount) &&
  row.contributionCount >= 0 &&
  typeof row.contributionPercentage === 'number';

export const toOrganization = (row: OrganizationRow) => ({
  name: row.displayName,
  slug: row.slug,
  logo: row.logo,
  contributions: row.contributionCount,
  contributionPercentage: row.contributionPercentage,
});

export const Organization = Type.Object({
  name: Type.String({ description: "The organization's display name." }),
  slug: Type.String({
    description:
      "The organization's slug in LFX Insights, as in its organization page URL `https://insights.linuxfoundation.org/company/{slug}`. It can change, for example when the organization is renamed. An empty string when the organization has no public page, so there is no page to link to.",
  }),
  logo: Type.String({
    description: "URL of the organization's logo image. An empty string when it has none.",
  }),
  contributions: Type.Integer({
    description:
      'Contributions attributed to the organization in the period that match the filters (count).',
  }),
  contributionPercentage: Type.Number({
    description:
      "The organization's share of the contributions attributed to any organization in the period that match the filters, in percent, rounded to two decimals. Contributions without an organization are left out, so the shares of all organizations add up to about 100.",
  }),
});

export const OrganizationParams = Type.Object({
  slug: Type.String({
    minLength: 1,
    description:
      "The organization's slug, as in its organization page URL `https://insights.linuxfoundation.org/company/{slug}` and in the `slug` the organization leaderboards return. An earlier slug of the organization, from before a rename or a merge, gets a `308` redirect to the same endpoint with the current slug.",
  }),
});

const profilePath = '/v0/pipes/org_page_profile.json';

export interface OrganizationProfileRow {
  displayName: string;
  logo: string;
  employeeCount: string;
  industry: string;
  description: string;
  website: string | null;
  domain: string | null;
  membership: string | null;
  canonicalSlug?: string | null;
}

const isOptionalString = (value: unknown) => value === null || isString(value);

const isOrganizationProfileRow = (row: OrganizationProfileRow) =>
  isString(row.displayName) &&
  isString(row.logo) &&
  isString(row.employeeCount) &&
  isString(row.industry) &&
  isString(row.description) &&
  isOptionalString(row.website) &&
  isOptionalString(row.domain) &&
  isOptionalString(row.membership) &&
  (row.canonicalSlug === undefined || isOptionalString(row.canonicalSlug));

// The pipe has no row for an unknown slug or for an organization whose affiliation is blocked, so
// null answers both and the organization routes return 404 for them.
// One lookup per request and slug: the redirect check and the routes ask for the same profile. A
// failed lookup is forgotten, so the route's own lookup tries again.
const profiles = new WeakMap<RequestLog, Map<string, Promise<OrganizationProfileRow | null>>>();

function rememberProfile(
  request: RequestLog,
  slug: string,
  fetch: typeof fetchOptionalPipe,
): Promise<OrganizationProfileRow | null> {
  let bySlug = profiles.get(request);
  if (!bySlug) {
    bySlug = new Map();
    profiles.set(request, bySlug);
  }
  const known = bySlug.get(slug);
  if (known) {
    return known;
  }
  const lookups = bySlug;
  const profile = fetch(request, profilePath, { orgSlug: slug }, isOrganizationProfileRow).then(
    ([row]) => row ?? null,
    (err: unknown) => {
      lookups.delete(slug);
      throw err;
    },
  );
  lookups.set(slug, profile);
  return profile;
}

export function findOrganizationProfile(
  request: RequestLog,
  slug: string,
): Promise<OrganizationProfileRow | null> {
  return rememberProfile(request, slug, fetchPipe);
}

export const OrganizationMoved = Type.Object(
  {
    statusCode: Type.Literal(308),
    code: Type.Literal('organization_moved'),
    error: Type.String({ description: 'The HTTP reason phrase, `Permanent Redirect`.' }),
    message: Type.String({ description: 'Human-readable explanation.' }),
    currentSlug: Type.String({
      description:
        "The organization's current slug. The `Location` header points at the same endpoint with it.",
    }),
  },
  { title: 'OrganizationMoved' },
);

const SLUG = /^[a-z0-9-]+$/;
// Browsers and clients re-check after a day: an unmerge can take the redirect away again.
const MOVED_CACHE_CONTROL = 'private, max-age=86400';

// Each organization route starts with this. It runs inside the response cache, so a cache hit costs
// no lookup and a redirect is never cached (only 200s are); a slug that moves after its response was
// cached can answer 200 until the entry expires.
export async function movedOrganization(
  request: FastifyRequest,
  reply: FastifyReply,
  slug: string,
): Promise<Static<typeof OrganizationMoved> | undefined> {
  // A failed lookup leaves the answer to the route, as before.
  const currentSlug = await rememberProfile(request, slug, fetchOptionalPipe).then(
    (profile) => profile?.canonicalSlug,
    () => undefined,
  );
  if (!currentSlug || currentSlug === slug || !SLUG.test(currentSlug)) {
    return undefined;
  }
  const queryStart = request.url.indexOf('?');
  const path = queryStart === -1 ? request.url : request.url.slice(0, queryStart);
  const query = queryStart === -1 ? '' : request.url.slice(queryStart);
  const location = path.replace(/\/organizations\/[^/]+/, `/organizations/${currentSlug}`) + query;
  reply.code(308).header('location', location).header('cache-control', MOVED_CACHE_CONTROL);
  return {
    statusCode: 308,
    code: 'organization_moved',
    error: 'Permanent Redirect',
    message: `This organization's slug is now ${currentSlug}`,
    currentSlug,
  };
}

export interface OrganizationYear {
  startDate: string;
  endDate: string;
  count: number;
}

// The yearly series behind the organization page charts have one row per calendar year with data,
// oldest first. An empty series is also what an unknown organization gets, which the profile tells
// apart.
export async function fetchOrganizationYears(
  request: RequestLog,
  slug: string,
  pipePath: string,
  countField: string,
): Promise<OrganizationYear[]> {
  const rows = await fetchPipe<Record<string, unknown>>(
    request,
    pipePath,
    { orgSlug: slug },
    (row) => isCalendarDay(row.startDate) && isCalendarDay(row.endDate) && isCount(row[countField]),
  );
  if (rows.length === 0 && !(await findOrganizationProfile(request, slug))) {
    throw new NotFoundError('Organization not found');
  }
  return rows.map((row) => ({
    startDate: toIsoUtc(row.startDate as string),
    endDate: toIsoUtc(row.endDate as string),
    count: row[countField] as number,
  }));
}
