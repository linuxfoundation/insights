// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// @vitest-environment node

import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { checkGuardrails } from './guardrail';

const { config, local } = vi.hoisted(() => ({
  config: {} as Record<string, string>,
  local: { isLocal: false },
}));

vi.mock('./common', () => ({
  get isLocal() {
    return local.isLocal;
  },
}));

mockNuxtImport('useRuntimeConfig', () => () => config);
global.createError = vi.fn((error) => error) as unknown as typeof createError;

const fields = [{ field: 'name', value: 'List' }];

beforeEach(() => {
  for (const key of Object.keys(config)) delete config[key];
  local.isLocal = false;
});

describe('checkGuardrails without guardrail IDs', () => {
  it.each(['staging', 'production', 'stagging', undefined])(
    'refuses on a built server with appEnv %j',
    async (appEnv) => {
      if (appEnv) config.appEnv = appEnv;
      config.awsBedrockWordFilterGuardrailId = 'word';

      await expect(checkGuardrails(fields)).rejects.toMatchObject({ statusCode: 503 });
    },
  );

  it('skips moderation under the nuxt dev server', async () => {
    local.isLocal = true;

    await expect(checkGuardrails(fields)).resolves.toEqual({ blocked: false });
  });
});
