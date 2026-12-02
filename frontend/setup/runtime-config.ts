// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { fileURLToPath } from 'node:url';

import { DEFAULT_REDIS_CACHE_MAX_BYTES } from '../server/utils/redis-cache-budget';
import rateLimiter from './rate-limiter';

const isProduction = process.env.NUXT_APP_ENV === 'production';

export default {
  // These are only available on the server-side and can be overridden by the .env file
  appEnv: process.env.APP_ENV,
  tinybirdBaseUrl: 'https://api.us-west-2.aws.tinybird.co',
  tinybirdToken: '',
  highlightedIds: '',
  redisUrl: '',
  // Route-cache writes stop above this Redis used_memory, leaving room for auth and rate-limit keys.
  redisCacheMaxBytes: DEFAULT_REDIS_CACHE_MAX_BYTES,
  githubApiToken: '',
  githubAppId: '',
  githubAppInstallationId: '',
  githubAppPrivateKey: '',
  githubInternalIssuesRepo: 'linuxfoundation/lfx-cdp-insights-ops',
  githubInternalProjectNumber: 30,
  githubInternalProjectTeam: 'Data Quality / Support',
  githubInternalProjectStatus: 'Backlog',
  lfxAuth0JwtSecret: '',
  lfxAuth0TokenClaimGroupKey: '',
  lfxAuth0TokenClaimGroupName: '',
  lfxAuth0TokenStaffClaimGroupName: '',
  lfxInsightsTeam: '',
  auth0ClientSecret: '',
  auth0CookieDomain: 'insights.linuxfoundation.org',
  jwtSecret: '',
  insightsDbWriteHost: 'localhost',
  insightsDbReadHost: 'localhost',
  insightsDbPort: 5432,
  insightsDbUsername: 'postgres',
  insightsDbPassword: 'example',
  insightsDbDatabase: 'insights',
  cmDbEnabled: process.env.NUXT_CM_DB_ENABLED === 'true' || isProduction,
  cmDbWriteHost: 'localhost',
  cmDbReadHost: 'localhost',
  cmDbPort: 5432,
  cmDbUsername: 'postgres',
  cmDbPassword: 'example',
  cmDbDatabase: 'crowd-web',
  temporalServerUrl: 'localhost:7233',
  temporalNamespace: 'default',
  temporalCertificate: '',
  temporalPrivateKey: '',
  temporalEncryptionKeyId: 'local',
  temporalEncryptionKey: '',
  // Decrypt-only keys during a key rotation; see parsePreviousEncryptionKeys in server/utils/temporal.ts.
  temporalEncryptionKeysPrevious: '',
  securityGithubToken: '',
  awsBedrockAccessKeyId: '',
  awsBedrockSecretAccessKey: '',
  awsBedrockRegion: 'us-east-1',
  awsBedrockWordFilterGuardrailId: '',
  awsBedrockContentFilterGuardrailId: '',
  awsBedrockGuardrailVersion: 'DRAFT',
  dataCopilotDefaultSegmentId: '',
  rateLimiter: rateLimiter,
  // Per-user daily Copilot input + output tokens; override with NUXT_CHAT_DAILY_TOKEN_BUDGET.
  chatDailyTokenBudget: 3_000_000,
  // Local API docs build; the image overrides it with NUXT_API_DOCS_DIR (see Dockerfile).
  apiDocsDir: fileURLToPath(new URL('../../api/docs/site/.vitepress/dist', import.meta.url)),
  // These are also exposed on the client-side
  public: {
    apiBase: '/api',
    appUrl: isProduction ? 'https://insights.linuxfoundation.org' : 'http://localhost:3000',
    appEnv: process.env.APP_ENV,
    auth0Domain: isProduction
      ? 'https://sso.linuxfoundation.org'
      : 'https://linuxfoundation-staging.auth0.com',
    auth0ClientId: '',
    auth0RedirectUri: isProduction
      ? 'https://insights.linuxfoundation.org/auth/callback'
      : 'http://localhost:3000/auth/callback',
    auth0Audience: isProduction
      ? 'https://insights.linuxfoundation.org/api/'
      : 'http://localhost:3000/api/',
    lfxSegmentCdnUrl: process.env.LFX_SEGMENT_CDN_URL || '',
    intercomId: isProduction ? 'w29sqomy' : 'mxl90k6y',
    intercomApiBase: 'https://api-iam.intercom.io',
  },
};
