// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { beforeEach, describe, expect, it } from 'vitest';

import { callsTo, mockFetch, tinybirdStub, useApp } from './helpers/tinybird.js';

const profilePath = '/v0/pipes/org_page_profile.json';

const profileRow = (canonicalSlug: string) => ({
  displayName: 'Microsoft',
  logo: '',
  employeeCount: '',
  industry: '',
  description: '',
  website: null,
  domain: null,
  membership: null,
  canonicalSlug,
});

// Each organization route with the pipe it reads its own data from.
const routes: [string, string][] = [
  ['', profilePath],
  ['/metrics', '/v0/pipes/org_page_kpis.json'],
  ['/projects', '/v0/pipes/org_page_projects.json'],
  ['/contributions', '/v0/pipes/org_page_activities_timeseries.json'],
  ['/active-contributors', '/v0/pipes/org_page_contributors_timeseries.json'],
];

let currentSlug = 'microsoft';

const { get } = useApp();

beforeEach(() => {
  currentSlug = 'microsoft';
  mockFetch.mockImplementation(
    tinybirdStub((url) => (url.pathname === profilePath ? [profileRow(currentSlug)] : [])),
  );
});

describe('organization routes with an earlier slug', () => {
  it.each(routes)('GET /v1-alpha/organizations/{slug}%s answers 308', async (suffix, dataPath) => {
    currentSlug = 'microsoft-corporation';

    const response = await get(`/v1-alpha/organizations/microsoft${suffix}?page=2`);

    expect(response.statusCode).toBe(308);
    expect(response.headers.location).toBe(
      `/v1-alpha/organizations/microsoft-corporation${suffix}?page=2`,
    );
    expect(response.headers['cache-control']).toBe('private, max-age=86400');
    expect(response.json()).toEqual({
      statusCode: 308,
      code: 'organization_moved',
      error: 'Permanent Redirect',
      message: "This organization's slug is now microsoft-corporation",
      currentSlug: 'microsoft-corporation',
    });
    expect(callsTo(profilePath)).toHaveLength(1);
    if (dataPath !== profilePath) {
      expect(callsTo(dataPath)).toHaveLength(0);
    }
  });

  it('ignores a current slug that is not a slug', async () => {
    currentSlug = 'Microsoft Corp';

    const response = await get('/v1-alpha/organizations/microsoft');

    expect(response.statusCode).toBe(200);
  });
});

describe('organization routes with the current slug', () => {
  it('answers the profile as before', async () => {
    const response = await get('/v1-alpha/organizations/microsoft');

    expect(response.statusCode).toBe(200);
    expect(response.headers.location).toBeUndefined();
    expect(response.headers['cache-control']).toBe('private, max-age=0');
    expect(response.json()).toMatchObject({ slug: 'microsoft', name: 'Microsoft' });
    expect(callsTo(profilePath)).toHaveLength(1);
  });

  it('answers a series route as before', async () => {
    const response = await get('/v1-alpha/organizations/microsoft/contributions');

    expect(response.statusCode).toBe(200);
    expect(response.headers.location).toBeUndefined();
    expect(callsTo('/v0/pipes/org_page_activities_timeseries.json')).toHaveLength(1);
  });
});
