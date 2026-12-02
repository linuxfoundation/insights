// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { createUIMessageStream, createUIMessageStreamResponse } from 'ai';
import { isError } from 'h3';
import type { Pool } from 'pg';

import { DataCopilot } from '~~/lib/chat/data-copilot';
import { InsightsProjectsRepository } from '~~/server/repo/insightsProjects.repo';
import { createChatAbortSignal } from '~~/server/utils/chat-abort';
import { assertConversationOwner } from '~~/server/utils/chat-conversation';
import { enforceChatQuota, enforceChatTokenBudget } from '~~/server/utils/chat-quota';
import {
  MAX_CHAT_QUESTION_LENGTH,
  MAX_STREAM_BODY_BYTES,
  readChatRequest,
  streamRequestSchema,
} from '~~/server/utils/chat-request';

export const maxDuration = 30;

export default defineEventHandler(async (event): Promise<Response | Error> => {
  // Set streaming headers for Cloudflare compatibility
  setHeader(event, 'Cache-Control', 'no-cache, no-store, must-revalidate, no-transform');
  setHeader(event, 'Pragma', 'no-cache');
  setHeader(event, 'Expires', '0');
  setHeader(event, 'X-Accel-Buffering', 'no');
  setHeader(event, 'Connection', 'close');

  const config = useRuntimeConfig();
  // Started first so the deadline counts from request start; the body reader does not observe it.
  const abortSignal = createChatAbortSignal(event);

  try {
    const { messages, projectName, pipe, parameters, conversationId, projectSlug } =
      await readChatRequest(event, streamRequestSchema, MAX_STREAM_BODY_BYTES);

    const question = messages.filter((m) => m.role === 'user').pop()?.content;

    if (!question) {
      throw createError({ statusCode: 400, statusMessage: 'Question is required' });
    }
    if (question.length > MAX_CHAT_QUESTION_LENGTH) {
      throw createError({ statusCode: 413, statusMessage: 'Question is too long' });
    }

    await enforceChatQuota(event, 'stream', { failClosed: true });
    const onUsage = await enforceChatTokenBudget(event);

    // Generate conversationId if not provided
    const finalConversationId = conversationId || crypto.randomUUID();

    const insightsDbPool = event.context.insightsDbPool as Pool;
    const cmDbPool = event.context.cmDbPool as Pool;
    const userEmail = event.context.user.email;

    await assertConversationOwner(insightsDbPool, userEmail, conversationId);

    let segmentId = '';

    if (config.cmDbEnabled) {
      // find project by slug to get the segmentId
      const insightsProjectsRepo = new InsightsProjectsRepository(cmDbPool);
      const insightsProject = await insightsProjectsRepo.findInsightsProjectsBySlug(projectSlug);
      if (!insightsProject) {
        throw createError({ statusCode: 404, statusMessage: 'Project not found' });
      }
      segmentId = insightsProject.segmentId;
    } else {
      segmentId = config.dataCopilotDefaultSegmentId;
    }

    const dataCopilot = new DataCopilot({ abortSignal, onUsage });
    await dataCopilot.initialize();

    const stream = createUIMessageStream({
      execute: async ({ writer }) => {
        await dataCopilot.streamingAgentRequestHandler({
          currentQuestion: question,
          segmentId: segmentId,
          projectSlug,
          projectName,
          pipe,
          parameters,
          conversationId: finalConversationId,
          insightsDbPool,
          userEmail,
          dataStream: writer,
        });
      },
    });

    return createUIMessageStreamResponse({ stream });
  } catch (error) {
    if (isError(error)) throw error;
    throw createError({
      statusCode: 500,
      statusMessage:
        error instanceof Error ? error.message : 'An error occurred processing your request',
    });
  }
});
