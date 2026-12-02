// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { BedrockRuntimeClient, ApplyGuardrailCommand } from '@aws-sdk/client-bedrock-runtime';
import type { H3Event } from 'h3';

import { enforceChatQuota } from './chat-quota';
import { isLocal } from './common';

// Per-pod cap on in-flight moderation checks, so slow Bedrock calls can't pile up requests.
export const MAX_CONCURRENT_MODERATIONS = 8;
let inFlight = 0;

interface GuardrailResult {
  blocked: boolean;
  field?: string;
  message?: string;
}

interface FieldInput {
  field: string;
  value: string;
}

function getClient(
  region: string,
  accessKeyId: string,
  secretAccessKey: string,
): BedrockRuntimeClient {
  // Only pass explicit credentials when both are set;
  // otherwise fall back to standard AWS credential resolution (e.g. IAM roles)
  const credentials = accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined;

  return new BedrockRuntimeClient({
    region,
    ...(credentials && { credentials }),
    // A hung call must not hold the request open.
    requestHandler: {
      requestTimeout: 5_000,
      connectionTimeout: 5_000,
      throwOnRequestTimeout: true,
    },
  });
}

async function applyGuardrail(
  client: BedrockRuntimeClient,
  guardrailId: string,
  guardrailVersion: string,
  text: string,
): Promise<boolean> {
  const command = new ApplyGuardrailCommand({
    guardrailIdentifier: guardrailId,
    guardrailVersion,
    source: 'INPUT',
    content: [{ text: { text } }],
  });

  const response = await client.send(command);
  return response.action === 'NONE';
}

/**
 * Checks fields against AWS Bedrock Guardrails in two phases:
 * Phase 1 (word filter, free): screens for profanity
 * Phase 2 (content filter, paid): screens for hate, insults, sexual, violence, misconduct
 * Phase 2 only runs if Phase 1 passes.
 *
 * Reads guardrail configuration from runtime config automatically.
 */
export async function checkGuardrails(
  event: H3Event,
  fields: FieldInput[],
): Promise<GuardrailResult> {
  const runtimeConfig = useRuntimeConfig();
  const accessKeyId = runtimeConfig.awsBedrockAccessKeyId;
  const secretAccessKey = runtimeConfig.awsBedrockSecretAccessKey;
  const wordFilterGuardrailId = runtimeConfig.awsBedrockWordFilterGuardrailId;
  const contentFilterGuardrailId = runtimeConfig.awsBedrockContentFilterGuardrailId;
  const guardrailVersion = runtimeConfig.awsBedrockGuardrailVersion;
  const region = runtimeConfig.awsBedrockRegion;

  if ((!wordFilterGuardrailId || !contentFilterGuardrailId) && !isLocal) {
    console.error('Guardrail IDs not configured, refusing public collection content');
    throw createError({ statusCode: 503, statusMessage: 'Content moderation is unavailable' });
  }

  if (!wordFilterGuardrailId) {
    console.warn('Guardrail word filter ID not configured, skipping moderation checks');
    return { blocked: false };
  }

  if (inFlight >= MAX_CONCURRENT_MODERATIONS) {
    throw createError({
      statusCode: 503,
      statusMessage: 'Content moderation is busy, please retry',
    });
  }

  inFlight++;
  try {
    // Paid calls stay bounded per user even while Redis is down.
    await enforceChatQuota(event, 'moderation', {
      limitMessage: 'Too many collection updates.',
      failClosed: true,
    });
    return await moderate(
      getClient(region, accessKeyId, secretAccessKey),
      wordFilterGuardrailId,
      contentFilterGuardrailId,
      guardrailVersion,
      fields,
    );
  } finally {
    inFlight--;
  }
}

async function moderate(
  client: BedrockRuntimeClient,
  wordFilterGuardrailId: string,
  contentFilterGuardrailId: string,
  guardrailVersion: string,
  fields: FieldInput[],
): Promise<GuardrailResult> {
  // Phase 1: Word filter (free) - check all fields
  for (const { field, value } of fields) {
    if (!value) continue;

    const passed = await applyGuardrail(client, wordFilterGuardrailId, guardrailVersion, value);
    if (!passed) {
      return {
        blocked: true,
        field,
        message: `The ${field} contains inappropriate language. Please revise and try again.`,
      };
    }
  }

  // Phase 2: Content filter (paid) - only runs if Phase 1 passes
  if (!contentFilterGuardrailId) {
    console.warn('Guardrail content filter ID not configured, skipping content moderation');
    return { blocked: false };
  }

  for (const { field, value } of fields) {
    if (!value) continue;

    const passed = await applyGuardrail(client, contentFilterGuardrailId, guardrailVersion, value);
    if (!passed) {
      return {
        blocked: true,
        field,
        message: `The ${field} contains content that violates our guidelines. Please revise and try again.`,
      };
    }
  }

  return { blocked: false };
}
