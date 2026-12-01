// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { H3Event } from 'h3';
import { z } from 'zod';

import { configSchema } from '../../lib/chat/chart/types';
import { MAX_CHAT_QUESTION_LENGTH } from '../../lib/chat/limits';
import { readBoundedJsonBody } from './request-body';

export const MAX_STREAM_BODY_BYTES = 1024 * 1024;
export const MAX_CHART_BODY_BYTES = 2 * 1024 * 1024;
export const MAX_CHART_RESULT_ROWS = 5000;
export const MAX_CHART_CONFIG_BYTES = 64 * 1024;
export const MAX_CHART_ROW_BYTES = 8 * 1024;
export { MAX_CHAT_QUESTION_LENGTH };
const MAX_PARAMETERS_BYTES = 4096;

const conversationId = z.uuid().optional();
const jsonSize = (value: unknown) => Buffer.byteLength(JSON.stringify(value ?? null));

export const streamRequestSchema = z.object({
  messages: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string() }))
    .max(200),
  projectSlug: z.string().min(1).max(255),
  projectName: z.string().max(255).optional(),
  pipe: z.string().max(255).optional(),
  parameters: z
    .record(z.string(), z.unknown())
    .optional()
    .refine((p) => jsonSize(p) <= MAX_PARAMETERS_BYTES, 'parameters too large'),
  conversationId,
});

export const chartRequestSchema = z.object({
  results: z
    .array(
      z
        .record(
          z.string(),
          z.union([
            z.string(),
            z.number(),
            z.boolean(),
            z.null(),
            z.array(z.unknown()),
            z.record(z.string(), z.unknown()),
          ]),
        )
        .refine((row) => jsonSize(row) <= MAX_CHART_ROW_BYTES, 'result row too large'),
    )
    .max(MAX_CHART_RESULT_ROWS),
  userQuery: z.string().max(MAX_CHAT_QUESTION_LENGTH).optional(),
  currentConfig: configSchema
    .optional()
    .refine((c) => jsonSize(c) <= MAX_CHART_CONFIG_BYTES, 'currentConfig too large'),
  instructions: z.string().max(MAX_CHAT_QUESTION_LENGTH).optional(),
  conversationId,
});

// Reads and validates a chat request body before any model call.
export async function readChatRequest<T extends z.ZodType>(
  event: H3Event,
  schema: T,
  maxBytes: number,
): Promise<z.infer<T>> {
  const body = await readBoundedJsonBody(event, maxBytes);
  if (body === undefined) {
    throw createError({ statusCode: 413, statusMessage: 'Request body is missing or too large' });
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid request body' });
  }
  return parsed.data;
}
