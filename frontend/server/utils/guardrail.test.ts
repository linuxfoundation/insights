// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// @vitest-environment node

import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import type { H3Event } from 'h3';
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { checkGuardrails, MAX_CONCURRENT_MODERATIONS } from './guardrail';

const { config, local } = vi.hoisted(() => ({
  config: {} as Record<string, string>,
  local: { isLocal: false },
}));

const { mockEnforceQuota, mockSend } = vi.hoisted(() => ({
  mockEnforceQuota: vi.fn(),
  mockSend: vi.fn(),
}));

vi.mock('./chat-quota', () => ({ enforceChatQuota: mockEnforceQuota }));

vi.mock('@aws-sdk/client-bedrock-runtime', () => ({
  BedrockRuntimeClient: class {
    send = mockSend;
  },
  ApplyGuardrailCommand: class {},
}));

vi.mock('./common', () => ({
  get isLocal() {
    return local.isLocal;
  },
}));

mockNuxtImport('useRuntimeConfig', () => () => config);
global.createError = vi.fn((error) => error) as unknown as typeof createError;

const fields = [{ field: 'name', value: 'List' }];
const event = {} as H3Event;

beforeEach(() => {
  vi.clearAllMocks();
  mockEnforceQuota.mockResolvedValue(undefined);
  mockSend.mockResolvedValue({ action: 'NONE' });
  for (const key of Object.keys(config)) delete config[key];
  local.isLocal = false;
});

describe('checkGuardrails without guardrail IDs', () => {
  it.each(['staging', 'production', 'stagging', undefined])(
    'refuses on a built server with appEnv %j',
    async (appEnv) => {
      if (appEnv) config.appEnv = appEnv;
      config.awsBedrockWordFilterGuardrailId = 'word';

      await expect(checkGuardrails(event, fields)).rejects.toMatchObject({ statusCode: 503 });
    },
  );

  it('skips moderation under the nuxt dev server', async () => {
    local.isLocal = true;

    await expect(checkGuardrails(event, fields)).resolves.toEqual({ blocked: false });
  });
});

describe('checkGuardrails limits', () => {
  beforeEach(() => {
    config.awsBedrockWordFilterGuardrailId = 'word';
    config.awsBedrockContentFilterGuardrailId = 'content';
  });

  it('charges the user quota before calling Bedrock', async () => {
    mockEnforceQuota.mockRejectedValue({ statusCode: 429 });

    await expect(checkGuardrails(event, fields)).rejects.toMatchObject({ statusCode: 429 });
    expect(mockEnforceQuota).toHaveBeenCalledWith(
      event,
      'moderation',
      expect.objectContaining({ limitMessage: 'Too many collection updates.' }),
    );
    expect(mockSend).not.toHaveBeenCalled();
  });

  it('refuses checks beyond the in-flight cap and frees slots when they finish', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    mockSend.mockImplementation(async () => {
      await gate;
      return { action: 'NONE' };
    });

    const running = Array.from({ length: MAX_CONCURRENT_MODERATIONS }, () =>
      checkGuardrails(event, fields),
    );
    await vi.waitFor(() => expect(mockSend).toHaveBeenCalledTimes(MAX_CONCURRENT_MODERATIONS));

    await expect(checkGuardrails(event, fields)).rejects.toMatchObject({ statusCode: 503 });
    expect(mockEnforceQuota).toHaveBeenCalledTimes(MAX_CONCURRENT_MODERATIONS);

    release();
    await Promise.all(running);
    await expect(checkGuardrails(event, fields)).resolves.toEqual({ blocked: false });
  });
});
