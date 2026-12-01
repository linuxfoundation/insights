// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// @vitest-environment node

import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { checkGuardrails } from './guardrail';

const { config } = vi.hoisted(() => ({ config: {} as Record<string, string> }));

mockNuxtImport('useRuntimeConfig', () => () => config);
global.createError = vi.fn((error) => error) as unknown as typeof createError;

const fields = [{ field: 'name', value: 'List' }];

beforeEach(() => {
  for (const key of Object.keys(config)) delete config[key];
});

describe('checkGuardrails without guardrail IDs', () => {
  it.each(['staging', 'production'])('refuses in %s', async (appEnv) => {
    config.appEnv = appEnv;
    config.awsBedrockWordFilterGuardrailId = 'word';

    await expect(checkGuardrails(fields)).rejects.toMatchObject({ statusCode: 503 });
  });

  it('skips moderation in local development', async () => {
    config.appEnv = 'local';

    await expect(checkGuardrails(fields)).resolves.toEqual({ blocked: false });
  });
});
