// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createAmazonBedrock } from '@ai-sdk/amazon-bedrock';
import { createMCPClient } from '@ai-sdk/mcp';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { LanguageModel } from 'ai';
import { ofetch } from 'ofetch';
import type { Pool } from 'pg';

import type { ChatResponse, IChatResponseDb } from '../../server/repo/chat.repo';
import { ChatRepository } from '../../server/repo/chat.repo';
import { TextToSqlAgent, PipeAgent, RouterAgent, AuditorAgent } from './agents';
import { RouterDecisionAction, StreamDataStatus, StreamDataType } from './enums';
import { executePipeInstructions, executeTextToSqlInstructions } from './instructions';
import { MAX_CHAT_HISTORY_MESSAGES, MAX_CHAT_QUESTION_LENGTH } from './limits';
import { assertCopilotPipe, buildCopilotPipeParams } from './pipe-guard';
import type {
  AgentResponseCompleteParams,
  AuditorAgentInput,
  ChatMessage,
  ChatRunOptions,
  ChatUsageRecorder,
  DataCopilotQueryInput,
  PipeAgentInput,
  PipeAgentStreamInput,
  PipeInstructions,
  RouterAgentInput,
  RouterOutput,
  TextToSqlAgentInput,
  TextToSqlAgentStreamInput,
} from './types';
import { generateDataSummary } from './utils/data-summary';
import { writeStreamData } from './utils/stream-data';

const bedrock = createAmazonBedrock({
  accessKeyId: process.env.NUXT_AWS_BEDROCK_ACCESS_KEY_ID,
  secretAccessKey: process.env.NUXT_AWS_BEDROCK_SECRET_ACCESS_KEY,
  region: process.env.NUXT_AWS_BEDROCK_REGION,
});

type MCPClient = Awaited<ReturnType<typeof createMCPClient>>;

type TbTools = Record<
  string,
  {
    description?: string;
    meta?: { description?: string };
    inputSchema?: unknown;
    parameters?: unknown;
    schema?: unknown;
    [key: string]: unknown; // Allow additional properties
  }
>;

export class DataCopilot {
  /** MCP client for communicating with Tinybird services */
  private mcpClient!: MCPClient;

  /** Available Tinybird tools loaded from MCP server */
  private tbTools: TbTools = {};

  /** Human-readable overview of tools for router agent decision making */
  private toolsOverview: string = '';

  /** Tinybird bucketId for the current project — fetched once and reused across all pipe calls */
  private bucketId: number | null = null;
  /** Validated slug of the project this chat runs on */
  private projectSlug = '';

  /** Tinybird MCP server URL */
  private tbMcpUrl: string = '';

  /** Amazon Bedrock language model instance for routing and piping agents (Sonnet) */
  private sonnetModel: LanguageModel;

  /** Amazon Bedrock language model instance for text-to-SQL, auditor, and chart agents (Opus) */
  private opusModel: LanguageModel;

  /** Bedrock model identifier for general agents */
  private readonly BEDROCK_SONNET_MODEL_ID = 'us.anthropic.claude-sonnet-5-5';

  /** Bedrock model identifier for text-to-SQL and pipe agent */
  private readonly BEDROCK_OPUS_MODEL_ID = 'us.anthropic.claude-opus-4-6-v1';

  /** Maximum number of auditor retry attempts */
  private readonly MAX_AUDITOR_RETRIES = 1;

  /** Maximum number of SQL execution retry attempts */
  private readonly MAX_SQL_RETRIES = 2;

  /** Stops every model call and Tinybird fetch once the request is cancelled or over budget */
  private readonly abortController = new AbortController();
  private readonly abortSignal: AbortSignal;
  private readonly onUsage?: ChatRunOptions['onUsage'];

  constructor({ abortSignal, onUsage }: ChatRunOptions = {}) {
    this.abortSignal = abortSignal
      ? AbortSignal.any([abortSignal, this.abortController.signal])
      : this.abortController.signal;
    this.onUsage = onUsage;
    this.sonnetModel = bedrock(this.BEDROCK_SONNET_MODEL_ID);
    this.opusModel = bedrock(this.BEDROCK_OPUS_MODEL_ID);
    this.tbMcpUrl = `https://mcp.tinybird.co?token=${process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN}&host=${process.env.NUXT_TINYBIRD_BASE_URL}`;
  }

  /**
   * Initialize MCP client connection and load Tinybird tools
   */
  async initialize(): Promise<void> {
    this.abortSignal.throwIfAborted();
    const url = new URL(this.tbMcpUrl);

    this.mcpClient = await createMCPClient({
      transport: new StreamableHTTPClientTransport(url, {
        sessionId: `session_${Date.now()}`,
      }),
      initializationOptions: { signal: this.abortSignal },
    });
    // Closing the client rejects pending MCP requests, including tool discovery below.
    this.abortSignal.addEventListener('abort', () => void this.mcpClient.close().catch(() => {}), {
      once: true,
    });

    const allTools = await this.mcpClient.tools({});
    this.abortSignal.throwIfAborted();

    // Filter out tools with empty descriptions — Bedrock rejects them with a validation error
    this.tbTools = Object.fromEntries(
      Object.entries(allTools as Record<string, any>).filter(([_, tool]: [string, any]) => {
        const description =
          (tool?.description as string) || (tool?.meta?.description as string) || '';
        return description.trim().length > 0;
      }),
    );

    this.buildToolsOverview();
  }

  /**
   * Fetch and store the Tinybird bucketId for a project.
   * Uses ofetch directly to stay outside the Nuxt server context (no useStorage/createError).
   */
  private async fetchBucketId(project: string): Promise<void> {
    if (!project) return;
    const tinybirdBaseUrl =
      process.env.NUXT_TINYBIRD_BASE_URL || 'https://api.us-west-2.aws.tinybird.co';
    const tinybirdToken = process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN;
    if (!tinybirdToken) return;
    try {
      const response = await ofetch(
        `${tinybirdBaseUrl}/v0/pipes/project_buckets.json?project=${encodeURIComponent(project)}`,
        {
          headers: { Authorization: `Bearer ${tinybirdToken}` },
          signal: AbortSignal.any([this.abortSignal, AbortSignal.timeout(10000)]),
        },
      );
      this.bucketId = response.data?.[0]?.bucketId ?? null;
    } catch (error) {
      this.abortSignal.throwIfAborted();
      console.error(`[DataCopilot] Failed to fetch bucketId for "${project}":`, error);
      this.bucketId = null;
    }
  }

  /**
   * Route agent ad-hoc SQL through the same checks as generated queries and drop free-form query tools
   */
  private scopeQueryTools(segmentId: string): void {
    delete this.tbTools['explore_data'];
    delete this.tbTools['text_to_sql'];
    delete this.tbTools['list_service_datasources'];
    const callEndpoint = this.tbTools['call_endpoint'] as
      | (TbTools[string] & { execute?: (input: unknown, options: unknown) => Promise<unknown> })
      | undefined;
    const callEndpointExecute = callEndpoint?.execute;
    if (callEndpointExecute) {
      // Same pipe allow-list, filters and server scope as executed pipe plans.
      this.tbTools['call_endpoint'] = {
        ...callEndpoint,
        execute: async (
          { endpoint_name, params, response_format }: Record<string, unknown>,
          options: unknown,
        ) => {
          assertCopilotPipe(endpoint_name);
          const scopedParams = buildCopilotPipeParams(endpoint_name, params, {
            project: this.projectSlug,
            bucketId: this.bucketId,
          });
          return callEndpointExecute(
            { endpoint_name, params: scopedParams, response_format },
            options,
          );
        },
      };
    } else {
      delete this.tbTools['call_endpoint'];
    }
    const executeQuery = this.tbTools['execute_query'];
    if (executeQuery) {
      this.tbTools['execute_query'] = {
        ...executeQuery,
        execute: async ({ sql }: { sql?: unknown }) => {
          if (typeof sql !== 'string') throw new Error('Query rejected: sql must be a string');
          return executeTextToSqlInstructions(sql, segmentId, this.abortSignal);
        },
      };
    }
  }

  /**
   * Build human-readable overview of available tools for the router agent
   */
  private buildToolsOverview(): void {
    const excludedFromOverview = new Set([
      'explore_data',
      'text_to_sql',
      'list_endpoints',
      'list_service_datasources',
    ]);

    this.toolsOverview = Object.entries(this.tbTools)
      .filter(([name]) => !excludedFromOverview.has(name))
      .map(([name, def]: [string, TbTools[string]]) => {
        try {
          const description = def?.description || def?.meta?.description || '';
          const inputSchema = def?.inputSchema || def?.parameters || def?.schema || undefined;
          const params = inputSchema ? JSON.stringify(inputSchema, null, 2) : undefined;
          return [`- ${name}: ${description}`, params ? `  params: ${params}` : undefined]
            .filter(Boolean)
            .join('\n');
        } catch {
          return `- ${name}`;
        }
      })
      .join('\n');
  }

  /**
   * Save chat response to database
   */
  private async saveChatResponse(
    response: ChatResponse,
    insightsDbPool: Pool,
    userEmail: string,
  ): Promise<string> {
    const chatRepo = new ChatRepository(insightsDbPool);
    return await chatRepo.saveChatResponse(response, userEmail);
  }

  /**
   * Create initial chat response early to get ID for tracking agent steps
   */
  private async createInitialChatResponse(
    userPrompt: string,
    insightsDbPool: Pool,
    userEmail: string,
    conversationId?: string,
  ): Promise<string> {
    const chatRepo = new ChatRepository(insightsDbPool);
    return await chatRepo.createInitialChatResponse(userPrompt, userEmail, conversationId);
  }

  /**
   * Update chat response with final data
   */
  private async updateChatResponse(
    chatResponseId: string,
    response: Omit<ChatResponse, 'userPrompt'>,
    insightsDbPool: Pool,
  ): Promise<void> {
    const chatRepo = new ChatRepository(insightsDbPool);
    return await chatRepo.updateChatResponse(chatResponseId, response);
  }

  /**
   * Counts a model step against the user's token budget; cancels the run when it is spent
   */
  private readonly recordUsage: ChatUsageRecorder = async (usage) => {
    try {
      await this.onUsage?.(usage);
    } catch (error) {
      this.abortController.abort(error);
      throw error;
    }
  };

  /**
   * Stops the run if the last model step was cancelled or spent the budget
   */
  private checkpoint<T>(output: T): T {
    this.abortSignal.throwIfAborted();
    return output;
  }

  /**
   * Track an agent execution step
   */
  private async trackAgentStep(
    chatResponseId: string,
    agent: 'ROUTER' | 'PIPE' | 'TEXT_TO_SQL' | 'AUDITOR' | 'CHART' | 'EXECUTE_INSTRUCTIONS',
    response: any | undefined,
    responseTimeSeconds: number,
    insightsDbPool: Pool,
    errorMessage?: string,
    instructions?: string,
  ): Promise<void> {
    const chatRepo = new ChatRepository(insightsDbPool);

    // For now, we use the Opus model for TextToSql and Auditor Agents.
    // The model is currently too slow for both the Pipe and Router agents.
    let model: string | undefined = this.BEDROCK_SONNET_MODEL_ID;

    if (agent === 'EXECUTE_INSTRUCTIONS') {
      model = undefined;
    } else if (agent === 'TEXT_TO_SQL' || agent === 'AUDITOR') {
      model = this.BEDROCK_OPUS_MODEL_ID;
    }
    await chatRepo.saveAgentStep({
      chatResponseId,
      agent,
      model,
      response,
      inputTokens: response?.usage?.inputTokens || 0,
      outputTokens: response?.usage?.outputTokens || 0,
      responseTimeSeconds,
      instructions,
      errorMessage,
    });
  }

  /**
   * Executes the router agent to analyze user queries and determine the optimal processing strategy.
   * The router acts as the decision-making component that routes requests to either SQL generation
   * or data pipeline processing based on query complexity and intent.
   *
   * @param messages - User conversation history providing context for the query
   * @param date - Current date string for time-based query filtering
   * @param projectName - Project identifier for data scoping and access control
   * @param pipe - Main data endpoint or pipeline identifier
   * @param parametersString - Additional query parameters serialized as JSON
   * @param segmentId - Data segment filter for multi-tenant data access
   * @returns Router decision with next action, reasoning, and selected tools
   */
  private async runRouterAgent({
    messages,
    date,
    projectName,
    pipe,
    parametersString,
    segmentId,
    previousWasClarification,
  }: Omit<RouterAgentInput, 'toolsOverview' | 'model' | 'tools'>) {
    const agent = new RouterAgent();
    return this.checkpoint(
      await agent.execute({
        abortSignal: this.abortSignal,
        onUsage: this.recordUsage,
        model: this.sonnetModel,
        messages,
        tools: this.tbTools,
        toolsOverview: this.toolsOverview,
        date,
        projectName,
        pipe,
        parametersString,
        segmentId,
        previousWasClarification,
      }),
    );
  }

  /**
   * Executes the text-to-SQL agent to convert natural language questions into executable SQL queries.
   * This agent understands database schemas, applies proper filtering, and generates optimized queries
   * for direct data access when users need raw data rather than processed analytics.
   *
   * @param messages - Original conversation context for understanding query intent
   * @param date - Current date for constructing time-based WHERE conditions
   * @param projectName - Project context for database table scoping
   * @param pipe - Data source identifier for table selection
   * @param parametersString - Additional query parameters for filtering
   * @param segmentId - Segment identifier for multi-tenant data filtering
   * @param reformulatedQuestion - Clarified question from router agent for better SQL generation
   * @returns SQL query string with explanation and token usage metrics
   */
  private async runTextToSqlAgent({
    messages,
    date,
    projectName,
    pipe,
    parametersString,
    segmentId,
    reformulatedQuestion,
  }: TextToSqlAgentInput) {
    const followUpTools = this.tbTools;
    delete followUpTools['execute_query'];

    const agent = new TextToSqlAgent();
    return this.checkpoint(
      await agent.execute({
        abortSignal: this.abortSignal,
        onUsage: this.recordUsage,
        model: this.opusModel,
        messages,
        tools: followUpTools,
        date,
        projectName,
        pipe,
        parametersString,
        segmentId,
        reformulatedQuestion,
      }),
    );
  }

  /**
   * Executes the pipe agent to generate tinybird pipeline instructions.
   * This agent designs multi-step workflows that use one or more tinybird pipes.
   * Each pipe is used to answer specific parts of the user's analytical question.
   *
   * @param messages - Original conversation context for understanding analytical requirements
   * @param date - Current date for time-based data filtering in pipeline steps
   * @param projectName - Project identifier for data access and pipeline scoping
   * @param pipe - Primary pipeline identifier for data source selection
   * @param parametersString - Additional processing parameters for pipeline configuration
   * @param segmentId - Segment filter for multi-tenant pipeline execution
   * @param reformulatedQuestion - Refined analytical question from router agent
   * @param toolNames - Selected Tinybird tools for pipeline construction (e.g., aggregation, transformation tools)
   * @returns Pipeline instructions with processing steps, column definitions, and explanation
   */
  private async runPipeAgent({
    messages,
    date,
    projectName,
    pipe,
    parametersString,
    segmentId,
    reformulatedQuestion,
    toolNames,
  }: Omit<PipeAgentInput, 'model' | 'tools'>) {
    const followUpTools: Record<string, unknown> = {};
    for (const toolName of toolNames) {
      if (this.tbTools[toolName]) {
        const tool = this.tbTools[toolName] as any;
        // Wrap execute to inject bucketId into every MCP tool call during planning
        followUpTools[toolName] =
          !!this.bucketId && this.tbTools[toolName]?.execute
            ? {
                ...this.tbTools[toolName],
                execute: async (params: any, options: unknown) =>
                  tool.execute({ bucketId: this.bucketId, ...params }, options),
              }
            : tool;
      }
    }
    const agent = new PipeAgent();
    return this.checkpoint(
      await agent.execute({
        abortSignal: this.abortSignal,
        onUsage: this.recordUsage,
        model: this.sonnetModel,
        messages,
        tools: followUpTools,
        date,
        projectName,
        pipe,
        parametersString,
        segmentId,
        reformulatedQuestion,
        toolNames,
      }),
    );
  }

  /**
   * Executes the auditor agent to validate whether retrieved data actually answers the user's question.
   * Uses statistical analysis of data structure and content without requiring full dataset transmission.
   *
   * @param messages - Conversation history for context
   * @param originalQuestion - The user's original question
   * @param reformulatedQuestion - Router's enhanced interpretation of the question
   * @param data - Retrieved data to validate
   * @param attemptNumber - Current retry attempt (0 for first attempt)
   * @param previousFeedback - Feedback from previous auditor run if this is a retry
   * @returns Validation result with summary or feedback for router
   */
  private async runAuditorAgent({
    messages,
    originalQuestion,
    reformulatedQuestion,
    data,
    attemptNumber,
    previousFeedback,
  }: Omit<AuditorAgentInput, 'model' | 'dataSummary'> & { data: any[] }) {
    const dataSummary = generateDataSummary(data);
    const agent = new AuditorAgent();
    return this.checkpoint(
      await agent.execute({
        abortSignal: this.abortSignal,
        onUsage: this.recordUsage,
        model: this.opusModel,
        messages,
        originalQuestion,
        reformulatedQuestion,
        dataSummary,
        attemptNumber,
        previousFeedback,
      }),
    );
  }

  /**
   * Run execution and validation loop with auditor feedback
   * Handles router execution, query/pipes execution, validation, and retries
   *
   * @returns Router action and results after validation
   */
  private async runExecutionWithAuditorLoop({
    messages,
    currentQuestion,
    date,
    projectName,
    pipe,
    parametersString,
    segmentId,
    previousWasClarification,
    dataStream,
    responseData,
    chatResponseId,
    insightsDbPool,
  }: {
    messages: ChatMessage[];
    currentQuestion: string;
    date: string;
    projectName: string;
    pipe: string;
    parametersString: string;
    segmentId: string;
    previousWasClarification: boolean;
    dataStream: any;
    responseData: ChatResponse;
    chatResponseId: string;
    insightsDbPool: Pool;
  }): Promise<{
    action: RouterDecisionAction;
    routerOutput: RouterOutput;
    sqlQuery?: string;
    pipeInstructions?: PipeInstructions;
  }> {
    let attemptNumber = 0;
    let previousFeedback: string | undefined = undefined;
    let currentMessages = messages;
    let routerOutput: RouterOutput;
    let sqlQuery: string | undefined = undefined;
    let pipeInstructions: PipeInstructions | undefined = undefined;
    let explanation: string | undefined = undefined;

    while (attemptNumber <= this.MAX_AUDITOR_RETRIES) {
      this.abortSignal.throwIfAborted();
      // Run router agent - only stream status on first attempt
      if (attemptNumber === 0) {
        writeStreamData(dataStream, {
          type: StreamDataType.ROUTER_STATUS,
          status: StreamDataStatus.ANALYZING,
        });
      }

      const routerStartTime = Date.now();
      try {
        routerOutput = await this.runRouterAgent({
          messages: currentMessages,
          date,
          projectName,
          pipe,
          parametersString,
          segmentId,
          previousWasClarification: attemptNumber === 0 ? previousWasClarification : false,
        });
        const routerResponseTime = (Date.now() - routerStartTime) / 1000;

        // Track router agent step
        await this.trackAgentStep(
          chatResponseId,
          'ROUTER',
          routerOutput,
          routerResponseTime,
          insightsDbPool,
        );
      } catch (error) {
        const routerResponseTime = (Date.now() - routerStartTime) / 1000;
        await this.trackAgentStep(
          chatResponseId,
          'ROUTER',
          undefined,
          routerResponseTime,
          insightsDbPool,
          error instanceof Error ? error.message : String(error),
        );
        throw error;
      }

      // Accumulate router token usage
      if (routerOutput.usage) {
        responseData.inputTokens += routerOutput.usage.inputTokens || 0;
        responseData.outputTokens += routerOutput.usage.outputTokens || 0;
      }

      // Handle STOP and ASK_CLARIFICATION - no auditor needed
      if (
        routerOutput.next_action === RouterDecisionAction.STOP ||
        routerOutput.next_action === RouterDecisionAction.ASK_CLARIFICATION
      ) {
        return { action: routerOutput.next_action, routerOutput };
      }

      // Router decided on CREATE_QUERY or PIPES - only stream complete status on first attempt
      if (attemptNumber === 0) {
        writeStreamData(dataStream, {
          type: StreamDataType.ROUTER_STATUS,
          status: StreamDataStatus.COMPLETE,
          reasoning: routerOutput.reasoning,
          reformulatedQuestion: routerOutput.reformulated_question,
        });
      }

      let data: any[] = [];

      // Execute based on router decision
      if (routerOutput.next_action === RouterDecisionAction.CREATE_QUERY) {
        const result = await this.handleCreateQueryAction({
          messages: currentMessages,
          date,
          projectName,
          pipe,
          parametersString,
          segmentId,
          reformulatedQuestion: routerOutput.reformulated_question,
          dataStream,
          chatResponseId,
          insightsDbPool,
        });
        sqlQuery = result.sqlQuery;
        explanation = result.explanation;
        data = result.data;
      } else if (routerOutput.next_action === RouterDecisionAction.PIPES) {
        const result = await this.handlePipesAction({
          messages: currentMessages,
          date,
          projectName,
          pipe,
          parametersString,
          segmentId,
          reformulatedQuestion: routerOutput.reformulated_question,
          toolNames: routerOutput.tools,
          dataStream,
          responseData,
          routerOutput,
          chatResponseId,
          insightsDbPool,
        });
        pipeInstructions = result.pipeInstructions;
        explanation = result.explanation;
        data = result.data;
      }

      // Stream auditor status
      writeStreamData(dataStream, {
        type: StreamDataType.AUDITOR_STATUS,
        status: attemptNumber === 0 ? StreamDataStatus.VALIDATING : StreamDataStatus.RETRYING,
        attempt: attemptNumber + 1,
        maxAttempts: this.MAX_AUDITOR_RETRIES + 1,
      });

      // Run auditor validation
      const auditorStartTime = Date.now();
      let auditorResult;
      try {
        auditorResult = await this.runAuditorAgent({
          messages: currentMessages,
          originalQuestion: currentQuestion,
          reformulatedQuestion: routerOutput.reformulated_question,
          data,
          attemptNumber,
          previousFeedback,
        });
        const auditorResponseTime = (Date.now() - auditorStartTime) / 1000;

        // Track auditor agent step
        await this.trackAgentStep(
          chatResponseId,
          'AUDITOR',
          auditorResult,
          auditorResponseTime,
          insightsDbPool,
          undefined, // Feedback is not an error, it's part of the response
        );
      } catch (error) {
        const auditorResponseTime = (Date.now() - auditorStartTime) / 1000;
        await this.trackAgentStep(
          chatResponseId,
          'AUDITOR',
          undefined,
          auditorResponseTime,
          insightsDbPool,
          error instanceof Error ? error.message : String(error),
        );
        throw error;
      }

      // Accumulate auditor token usage
      if (auditorResult.usage) {
        responseData.inputTokens += auditorResult.usage.inputTokens || 0;
        responseData.outputTokens += auditorResult.usage.outputTokens || 0;
      }

      if (auditorResult.is_valid) {
        // Data is valid, stream summary and data
        writeStreamData(dataStream, {
          type: StreamDataType.AUDITOR_STATUS,
          status: StreamDataStatus.VALIDATED,
          summary: auditorResult.summary,
          reasoning: auditorResult.reasoning,
        });

        // Stream data after auditor approval
        if (routerOutput.next_action === RouterDecisionAction.CREATE_QUERY) {
          writeStreamData(dataStream, {
            type: StreamDataType.SQL_RESULT,
            instructions: sqlQuery,
            explanation,
            data,
            chatResponseId,
          });
        } else if (routerOutput.next_action === RouterDecisionAction.PIPES) {
          writeStreamData(dataStream, {
            type: StreamDataType.PIPE_RESULT,
            instructions: pipeInstructions,
            explanation,
            data,
            chatResponseId,
          });
        }

        return { action: routerOutput.next_action, routerOutput, sqlQuery, pipeInstructions };
      }

      // Data is invalid
      if (attemptNumber >= this.MAX_AUDITOR_RETRIES) {
        // Max retries reached, send final status and stream data anyway
        writeStreamData(dataStream, {
          type: StreamDataType.AUDITOR_STATUS,
          status: StreamDataStatus.MAX_RETRIES,
          feedback: auditorResult.feedback_to_router,
          reasoning: auditorResult.reasoning,
        });

        // Stream data even though validation failed (max retries reached)
        if (routerOutput.next_action === RouterDecisionAction.CREATE_QUERY) {
          writeStreamData(dataStream, {
            type: StreamDataType.SQL_RESULT,
            instructions: sqlQuery,
            explanation,
            data,
            chatResponseId,
          });
        } else if (routerOutput.next_action === RouterDecisionAction.PIPES) {
          writeStreamData(dataStream, {
            type: StreamDataType.PIPE_RESULT,
            instructions: pipeInstructions,
            explanation,
            data,
            chatResponseId,
          });
        }

        return { action: routerOutput.next_action, routerOutput, sqlQuery, pipeInstructions };
      }

      // Prepare for retry - add feedback to messages and loop
      previousFeedback = auditorResult.feedback_to_router || undefined;
      attemptNumber++;

      writeStreamData(dataStream, {
        type: StreamDataType.AUDITOR_STATUS,
        status: StreamDataStatus.RETRYING,
        feedback: previousFeedback,
        attempt: attemptNumber + 1,
      });

      // Add feedback to conversation context for next iteration
      currentMessages = [
        ...currentMessages,
        {
          role: 'system',
          content: `Previous attempt did not produce valid results. Auditor feedback: ${previousFeedback}. \n
                    Please adjust your approach based on this feedback.`,
        },
      ];
    }

    // This should never be reached, but TypeScript needs it
    throw new Error('Auditor loop completed without returning a result');
  }

  /**
   * Send keepalive message to prevent Cloudflare timeout
   */
  private sendKeepalive(dataStream: any, message: string): void {
    writeStreamData(dataStream, {
      type: 'keepalive',
      message,
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Send progress update message
   */
  private sendProgress(dataStream: any, status: string, message: string): void {
    writeStreamData(dataStream, {
      type: StreamDataType.ROUTER_STATUS,
      status: 'progress',
      message,
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Build messages array from conversation history
   * Handles clarification merging if the previous response was ASK_CLARIFICATION
   */
  private async buildMessagesFromConversation(
    currentQuestion: string,
    conversationId: string | undefined,
    insightsDbPool: Pool,
    userEmail: string,
  ): Promise<{ messages: ChatMessage[]; previousWasClarification: boolean }> {
    const chatRepo = new ChatRepository(insightsDbPool);

    if (!conversationId) {
      // No conversation history, just return the current question
      return {
        messages: [{ role: 'user', content: currentQuestion }],
        previousWasClarification: false,
      };
    }

    const previousChatResponses = await chatRepo.getChatResponsesByConversation(
      conversationId,
      userEmail,
    );

    if (previousChatResponses.length === 0) {
      // No previous responses in this conversation
      return {
        messages: [{ role: 'user', content: currentQuestion }],
        previousWasClarification: false,
      };
    }

    // Check if the latest response was ASK_CLARIFICATION
    const latestResponse = previousChatResponses[
      previousChatResponses.length - 1
    ] as IChatResponseDb;
    const previousWasClarification =
      latestResponse.router_response === RouterDecisionAction.ASK_CLARIFICATION;

    if (previousWasClarification) {
      // Merge the clarification: combine the ambiguous question with the clarification answer
      const ambiguousQuestion = latestResponse.user_prompt.slice(0, MAX_CHAT_QUESTION_LENGTH);
      const mergedQuestion = `Original question: ${ambiguousQuestion}\n\nClarification provided: ${currentQuestion}`;

      // Build messages: [older history before clarification] + [merged question]
      const messages = previousChatResponses
        .slice(0, -1)
        .slice(-MAX_CHAT_HISTORY_MESSAGES)
        .map((response) => ({
          role: 'user' as const,
          content: response.user_prompt.slice(0, MAX_CHAT_QUESTION_LENGTH),
        }));

      // Add the merged question as the current message
      messages.push({
        role: 'user',
        content: mergedQuestion,
      });

      return { messages, previousWasClarification: true };
    }

    // Normal case: build messages from all previous responses + current question
    const messages = previousChatResponses.slice(-MAX_CHAT_HISTORY_MESSAGES).map((response) => ({
      role: 'user' as const,
      content: response.user_prompt.slice(0, MAX_CHAT_QUESTION_LENGTH),
    }));

    // Add the current question
    messages.push({
      role: 'user',
      content: currentQuestion,
    });

    return { messages, previousWasClarification: false };
  }

  /**
   * Main streaming handler that orchestrates the entire AI agent workflow
   */
  async streamingAgentRequestHandler({
    currentQuestion,
    segmentId,
    projectSlug,
    projectName,
    pipe,
    parameters,
    conversationId,
    insightsDbPool,
    userEmail,
    dataStream,
  }: DataCopilotQueryInput): Promise<void> {
    const parametersString = JSON.stringify(parameters || {});
    const date = new Date().toISOString().slice(0, 10);

    // Fetch bucketId once upfront — required by all Tinybird pipes for data partitioning
    this.projectSlug = projectSlug;
    await this.fetchBucketId(projectSlug);

    this.scopeQueryTools(segmentId ?? '');

    // Build messages from conversation history
    const { messages, previousWasClarification } = await this.buildMessagesFromConversation(
      currentQuestion,
      conversationId,
      insightsDbPool,
      userEmail,
    );

    // Create initial chat response early to get ID for tracking agent steps
    const chatResponseId = await this.createInitialChatResponse(
      currentQuestion,
      insightsDbPool,
      userEmail,
      conversationId,
    );

    // Stream the chat response ID immediately
    writeStreamData(dataStream, {
      type: StreamDataType.CHAT_RESPONSE_ID,
      id: chatResponseId,
      conversationId: conversationId || '',
    });

    const responseData: ChatResponse = {
      userPrompt: currentQuestion,
      inputTokens: 0,
      outputTokens: 0,
      model: this.BEDROCK_SONNET_MODEL_ID,
      conversationId: conversationId || '',
      routerResponse: RouterDecisionAction.STOP,
      routerReason: '',
      pipeInstructions: undefined as PipeInstructions | undefined,
      sqlQuery: undefined as string | undefined,
    };

    try {
      // Run execution with auditor loop (handles router, execution, validation, retries)
      const { action, routerOutput, sqlQuery, pipeInstructions } =
        await this.runExecutionWithAuditorLoop({
          messages,
          currentQuestion,
          date,
          projectName: projectName as string,
          pipe,
          parametersString,
          segmentId: segmentId as string,
          previousWasClarification,
          dataStream,
          responseData,
          chatResponseId,
          insightsDbPool,
        });

      // Handle STOP and ASK_CLARIFICATION actions
      if (action === RouterDecisionAction.STOP) {
        await this.handleStopAction(
          chatResponseId,
          routerOutput,
          responseData,
          dataStream,
          insightsDbPool,
          conversationId,
        );
        return;
      }

      if (action === RouterDecisionAction.ASK_CLARIFICATION) {
        await this.handleAskClarificationAction(
          chatResponseId,
          routerOutput,
          responseData,
          dataStream,
          insightsDbPool,
          conversationId,
        );
        return;
      }

      // Handle completed execution (CREATE_QUERY or PIPES)
      await this.handleResponseComplete({
        chatResponseId,
        responseData,
        routerOutput,
        pipeInstructions,
        sqlQuery,
        conversationId,
        insightsDbPool,
        dataStream,
      });
    } catch (error) {
      writeStreamData(dataStream, {
        type: 'router-status',
        status: 'error',
        error: error instanceof Error ? error.message : 'An error occurred',
      });
      throw error;
    }
  }

  /**
   * Handle router 'stop' action - send final response without further processing
   */
  private async handleStopAction(
    chatResponseId: string,
    routerOutput: RouterOutput,
    responseData: ChatResponse,
    dataStream: any,
    insightsDbPool: Pool,
    conversationId?: string,
  ): Promise<void> {
    writeStreamData(dataStream, {
      type: StreamDataType.ROUTER_STATUS,
      status: StreamDataStatus.COMPLETE,
      reasoning: routerOutput.reasoning,
    });

    await this.updateChatResponse(
      chatResponseId,
      {
        inputTokens: responseData.inputTokens,
        outputTokens: responseData.outputTokens,
        routerResponse: RouterDecisionAction.STOP,
        routerReason: routerOutput.reasoning,
        pipeInstructions: undefined,
        sqlQuery: undefined,
        model: this.BEDROCK_SONNET_MODEL_ID,
        conversationId: conversationId,
      },
      insightsDbPool,
    );
  }

  /**
   * Handle router 'ask_clarification' action - ask user for clarification
   */
  private async handleAskClarificationAction(
    chatResponseId: string,
    routerOutput: RouterOutput,
    responseData: ChatResponse,
    dataStream: any,
    insightsDbPool: Pool,
    conversationId?: string,
  ): Promise<void> {
    writeStreamData(dataStream, {
      type: StreamDataType.ROUTER_STATUS,
      status: StreamDataStatus.ASK_CLARIFICATION,
      question: routerOutput.clarification_question,
      reasoning: routerOutput.reasoning,
    });

    await this.updateChatResponse(
      chatResponseId,
      {
        inputTokens: responseData.inputTokens,
        outputTokens: responseData.outputTokens,
        routerResponse: RouterDecisionAction.ASK_CLARIFICATION,
        routerReason: routerOutput.reasoning,
        clarificationQuestion: routerOutput.clarification_question || undefined,
        pipeInstructions: undefined,
        sqlQuery: undefined,
        model: this.BEDROCK_SONNET_MODEL_ID,
        conversationId: conversationId,
      },
      insightsDbPool,
    );
  }

  /**
   * Handle router 'create_query' action - generate and execute SQL query with retry logic
   */
  private async handleCreateQueryAction({
    messages,
    date,
    projectName,
    pipe,
    parametersString,
    segmentId,
    reformulatedQuestion,
    dataStream,
    chatResponseId,
    insightsDbPool,
  }: TextToSqlAgentStreamInput & {
    chatResponseId: string;
    insightsDbPool: Pool;
  }): Promise<{ sqlQuery: string; explanation: string; data: any[] }> {
    let attemptNumber = 0;
    let errorContext: import('./types').SqlErrorContext | undefined = undefined;
    let lastGeneratedQuery = '';

    // Set up keepalive interval during long operation
    const keepaliveInterval = setInterval(() => {
      this.sendKeepalive(dataStream, 'Processing SQL query generation...');
    }, 15000); // Send keepalive every 15 seconds

    try {
      while (attemptNumber <= this.MAX_SQL_RETRIES) {
        // Send status update
        if (attemptNumber === 0) {
          this.sendProgress(dataStream, 'progress', 'Analyzing database schema...');
          writeStreamData(dataStream, {
            type: StreamDataType.SQL_STATUS,
            status: StreamDataStatus.EXECUTING,
            attempt: attemptNumber + 1,
            maxAttempts: this.MAX_SQL_RETRIES + 1,
          });
        } else {
          writeStreamData(dataStream, {
            type: StreamDataType.SQL_STATUS,
            status: StreamDataStatus.RETRYING,
            attempt: attemptNumber + 1,
            maxAttempts: this.MAX_SQL_RETRIES + 1,
            error: errorContext?.errorMessage,
          });
        }

        try {
          // Generate SQL query
          const sqlStartTime = Date.now();
          let textToSqlOutput;
          try {
            textToSqlOutput = await this.runTextToSqlAgent({
              messages,
              date,
              projectName,
              pipe,
              parametersString,
              segmentId,
              reformulatedQuestion,
              errorContext,
            });
            const sqlResponseTime = (Date.now() - sqlStartTime) / 1000;

            lastGeneratedQuery = textToSqlOutput.instructions;

            this.sendProgress(dataStream, 'progress', `SQL query generated! Executing...`);

            // Track successful Text-to-SQL agent execution
            await this.trackAgentStep(
              chatResponseId,
              'TEXT_TO_SQL',
              textToSqlOutput,
              sqlResponseTime,
              insightsDbPool,
            );
          } catch (agentError: any) {
            // Text-to-SQL agent itself failed
            const sqlResponseTime = (Date.now() - sqlStartTime) / 1000;
            await this.trackAgentStep(
              chatResponseId,
              'TEXT_TO_SQL',
              undefined,
              sqlResponseTime,
              insightsDbPool,
              agentError instanceof Error ? agentError.message : String(agentError),
            );
            throw agentError;
          }

          // Execute the query and track execution time
          const sqlExecutionStart = Date.now();
          let queryData;
          try {
            queryData = await executeTextToSqlInstructions(
              textToSqlOutput.instructions,
              segmentId,
              this.abortSignal,
            );
            const sqlExecutionTime = (Date.now() - sqlExecutionStart) / 1000;

            // Track successful SQL execution step
            await this.trackAgentStep(
              chatResponseId,
              'EXECUTE_INSTRUCTIONS',
              undefined,
              sqlExecutionTime,
              insightsDbPool,
              undefined,
              textToSqlOutput.instructions,
            );
          } catch (executionError: any) {
            // SQL execution failed
            const sqlExecutionTime = (Date.now() - sqlExecutionStart) / 1000;
            const errorMessage = this.extractSqlErrorMessage(executionError);

            // Track failed SQL execution
            await this.trackAgentStep(
              chatResponseId,
              'EXECUTE_INSTRUCTIONS',
              undefined,
              sqlExecutionTime,
              insightsDbPool,
              errorMessage,
              textToSqlOutput.instructions,
            );

            // Re-throw to handle retry logic
            throw executionError;
          }

          // Success - clear interval and return (don't stream data yet, auditor will do it)
          clearInterval(keepaliveInterval);

          return {
            sqlQuery: textToSqlOutput.instructions,
            explanation: textToSqlOutput.explanation,
            data: queryData,
          };
        } catch (executionError: any) {
          // Cancellation and spent budgets end the run instead of retrying.
          this.abortSignal.throwIfAborted();
          console.error(`SQL execution error (attempt ${attemptNumber + 1}):`, executionError);

          // Extract error message from Tinybird response
          const errorMessage = this.extractSqlErrorMessage(executionError);

          // Check if query contains UNION - TinyBird doesn't support it with CTEs
          let enhancedErrorMessage = errorMessage;
          if (lastGeneratedQuery.toUpperCase().includes('UNION')) {
            enhancedErrorMessage = `${errorMessage}\n\nCRITICAL: Your query contains UNION or UNION ALL, 
            which is NOT supported by TinyBird's SQL API. This is likely causing the error. 
            You MUST rewrite the query WITHOUT using UNION. 
            Instead:\n
            - Return a single result set with all data\n
            - Use CASE statements to categorize different data types\n
            - Add a 'type' or 'category' column to distinguish different aggregations\n
            - Do NOT attempt to combine multiple SELECTs with UNION`;
          }

          // Check if we've exhausted retries
          if (attemptNumber >= this.MAX_SQL_RETRIES) {
            clearInterval(keepaliveInterval);
            writeStreamData(dataStream, {
              type: StreamDataType.SQL_STATUS,
              status: StreamDataStatus.MAX_RETRIES,
              error: enhancedErrorMessage,
              attempt: attemptNumber + 1,
            });
            throw new Error(
              `SQL query failed after ${this.MAX_SQL_RETRIES + 1} attempts: ${enhancedErrorMessage}`,
            );
          }

          // Prepare for retry
          errorContext = {
            errorMessage: enhancedErrorMessage,
            previousQuery: lastGeneratedQuery,
            attemptNumber: attemptNumber + 1,
          };
          attemptNumber++;

          writeStreamData(dataStream, {
            type: StreamDataType.SQL_STATUS,
            status: StreamDataStatus.EXECUTION_ERROR,
            error: enhancedErrorMessage,
            attempt: attemptNumber,
          });

          // Continue to next iteration
        }
      }

      throw new Error('SQL retry loop completed without returning a result');
    } catch (error) {
      clearInterval(keepaliveInterval);
      throw error;
    }
  }

  /**
   * Extract user-friendly error message from Tinybird API error
   */
  private extractSqlErrorMessage(error: any): string {
    // Try to get detailed error from Tinybird response
    if (error.data?.error) {
      return error.data.error;
    }
    if (error.response?.data?.error) {
      return error.response.data.error;
    }
    if (error.message) {
      return error.message;
    }
    return String(error);
  }

  /**
   * Handle router 'pipes' action - generate and execute pipe instructions
   */
  private async handlePipesAction({
    messages,
    date,
    projectName,
    pipe,
    parametersString,
    segmentId,
    reformulatedQuestion,
    toolNames,
    responseData,
    chatResponseId,
    insightsDbPool,
  }: PipeAgentStreamInput & { chatResponseId: string; insightsDbPool: Pool }): Promise<{
    pipeInstructions: PipeInstructions;
    explanation: string;
    data: any[];
  }> {
    const pipeStartTime = Date.now();
    let pipeOutput;
    try {
      pipeOutput = await this.runPipeAgent({
        messages,
        date,
        projectName,
        pipe,
        parametersString,
        segmentId: segmentId as string,
        reformulatedQuestion,
        toolNames,
      });
      const pipeResponseTime = (Date.now() - pipeStartTime) / 1000;

      // Track Pipe agent execution
      await this.trackAgentStep(
        chatResponseId,
        'PIPE',
        pipeOutput,
        pipeResponseTime,
        insightsDbPool,
      );
    } catch (error) {
      const pipeResponseTime = (Date.now() - pipeStartTime) / 1000;
      await this.trackAgentStep(
        chatResponseId,
        'PIPE',
        undefined,
        pipeResponseTime,
        insightsDbPool,
        error instanceof Error ? error.message : String(error),
      );
      throw error;
    }

    // Accumulate token usage from pipe agent
    if (pipeOutput.usage) {
      responseData.inputTokens += pipeOutput.usage.inputTokens || 0;
      responseData.outputTokens += pipeOutput.usage.outputTokens || 0;
    }

    // Execute the pipes according to the instructions and combine results (don't stream data yet, auditor will do it)
    const pipeExecutionStart = Date.now();
    try {
      const combinedData = await executePipeInstructions(
        pipeOutput.instructions,
        { project: this.projectSlug, bucketId: this.bucketId },
        this.abortSignal,
      );
      const pipeExecutionTime = (Date.now() - pipeExecutionStart) / 1000;

      // Track successful pipe execution step
      await this.trackAgentStep(
        chatResponseId,
        'EXECUTE_INSTRUCTIONS',
        undefined,
        pipeExecutionTime,
        insightsDbPool,
        undefined,
        JSON.stringify(pipeOutput.instructions),
      );

      return {
        pipeInstructions: pipeOutput.instructions,
        explanation: pipeOutput.explanation,
        data: combinedData,
      };
    } catch (error) {
      const pipeExecutionTime = (Date.now() - pipeExecutionStart) / 1000;

      // Track failed pipe execution
      await this.trackAgentStep(
        chatResponseId,
        'EXECUTE_INSTRUCTIONS',
        undefined,
        pipeExecutionTime,
        insightsDbPool,
        error instanceof Error ? error.message : String(error),
        JSON.stringify(pipeOutput.instructions),
      );

      throw error;
    }
  }

  /**
   * Save final response to database
   */
  private async handleResponseComplete({
    chatResponseId,
    responseData,
    routerOutput,
    pipeInstructions,
    sqlQuery,
    conversationId,
    insightsDbPool,
  }: Omit<AgentResponseCompleteParams, 'userPrompt' | 'userEmail'> & {
    chatResponseId: string;
  }): Promise<void> {
    await this.updateChatResponse(
      chatResponseId,
      {
        inputTokens: responseData.inputTokens,
        outputTokens: responseData.outputTokens,
        routerResponse: routerOutput.next_action,
        routerReason: routerOutput.reasoning,
        pipeInstructions,
        sqlQuery,
        model: this.BEDROCK_SONNET_MODEL_ID,
        conversationId: conversationId,
      },
      insightsDbPool,
    );
  }
}
