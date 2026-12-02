// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { isError } from 'h3';
import { Pool } from 'pg';

import { generateChartConfig, modifyChartConfig } from '../../../lib/chat/chart/generator';
import { Result, Config, DataMapping } from '../../../lib/chat/chart/types';
import { ChatRepository } from '../../repo/chat.repo';
import { createChatAbortSignal } from '../../utils/chat-abort';
import { assertConversationOwner } from '../../utils/chat-conversation';
import {
  ChatTokenBudgetError,
  enforceChatQuota,
  enforceChatTokenBudget,
} from '../../utils/chat-quota';
import {
  chartRequestSchema,
  MAX_CHART_BODY_BYTES,
  readChatRequest,
} from '../../utils/chat-request';

export const maxDuration = 30;

// Helper function to get router reasoning from conversation
async function getRouterReasoningFromConversation(
  pool: Pool,
  userEmail: string,
  conversationId?: string,
): Promise<string | undefined> {
  if (!conversationId) return undefined;

  try {
    const chatRepo = new ChatRepository(pool);
    const latestResponse = await chatRepo.getLatestChatResponseByConversation(
      conversationId,
      userEmail,
    );

    return latestResponse?.routerReason || undefined;
  } catch (error) {
    console.error('Error fetching router reasoning from conversation:', error);
    return undefined;
  }
}

interface ChartConfigResponse {
  success: boolean;
  isModification: boolean;
  config?: Config | null;
  dataMapping?: DataMapping[] | null;
  isMetric?: boolean;
}

export default defineEventHandler(async (event): Promise<ChartConfigResponse | Error> => {
  const abortSignal = createChatAbortSignal(event);
  try {
    const { results, userQuery, currentConfig, instructions, conversationId } =
      await readChatRequest(event, chartRequestSchema, MAX_CHART_BODY_BYTES);

    await enforceChatQuota(event, 'chart', { failClosed: true });
    const runOptions = { onUsage: await enforceChatTokenBudget(event), abortSignal };

    const insightsDbPool = event.context.insightsDbPool as Pool;
    const userEmail = event.context.user.email;
    await assertConversationOwner(insightsDbPool, userEmail, conversationId);

    // Get router reasoning from conversation
    const routerReasoning = await getRouterReasoningFromConversation(
      insightsDbPool,
      userEmail,
      conversationId,
    );

    if (!results || !Array.isArray(results)) {
      throw createError({
        statusCode: 400,
        statusMessage: 'Results array is required',
      });
    }

    // If we have a current config and instructions, this is a modification request
    if (currentConfig && instructions) {
      const updatedConfig = await modifyChartConfig(
        currentConfig as Config,
        results as Result[],
        instructions,
        runOptions,
      );

      return {
        success: true,
        config: updatedConfig.config,
        isModification: true,
      };
    }

    // Otherwise, generate a new chart config
    if (!userQuery) {
      throw createError({
        statusCode: 400,
        statusMessage: 'User query is required for chart generation',
      });
    }

    const chartGeneration = await generateChartConfig(
      results as Result[],
      userQuery,
      routerReasoning,
      runOptions,
    );

    return {
      success: true,
      isMetric: chartGeneration.isMetric,
      config: chartGeneration.config,
      dataMapping: chartGeneration.dataMapping,
      isModification: false,
    };
  } catch (error) {
    if (isError(error)) throw error;
    if (error instanceof ChatTokenBudgetError) {
      throw createError({
        statusCode: 429,
        statusMessage: 'Too Many Requests',
        message: error.message,
      });
    }
    console.error('Chart generation/modification error:', error);
    throw createError({ statusCode: 500, statusMessage: 'Failed to process chart request' });
  }
});
