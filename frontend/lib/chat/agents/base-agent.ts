// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
/* eslint-disable @typescript-eslint/no-explicit-any */
// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { generateText, isStepCount } from 'ai';
import { extractJSON } from 'extract-first-json';
import { z } from 'zod';

import type { ChatMessage, ChatUsageRecorder } from '../types';

export abstract class BaseAgent<TInput, TOutput> {
  abstract readonly name: string;
  abstract readonly outputSchema: z.ZodType<TOutput>;
  // Undefined leaves sampling to the model; newer Bedrock models reject temperature.
  abstract readonly temperature: number | undefined;
  abstract readonly maxSteps: number;

  protected getConversationHistory(messages: ChatMessage[]): string {
    const userMessages = messages.filter((m) => m.role === 'user');
    if (userMessages.length > 1) {
      return JSON.stringify(userMessages.slice(0, -1), null, 2);
    }

    return '';
  }

  /**
   * Generates JSON format instructions based on the Zod schema
   */
  protected generateJSONInstructions(): string {
    try {
      const schemaShape = this.getSchemaShape(this.outputSchema);
      return `\n\n## OUTPUT FORMAT\nReturn your response as a JSON object with this exact structure:\n${JSON.stringify(
        schemaShape,
        null,
        2,
      )}\n\nDo not include any other text in your response, only the JSON object.
      DO NOT make any other comments.
      The response MUST be directly parseable with JSON.parse() without any additional parsing.
      DO NOT add explanations around the JSON object. No text before or after the JSON object.`;
    } catch (error) {
      console.error('Error generating JSON instructions', error);
      return '\n\nReturn your response as a valid JSON object.';
    }
  }

  /**
   * Extracts the shape of a Zod schema for documentation
   */
  private getSchemaShape(schema: z.ZodType<any>): any {
    if (schema instanceof z.ZodObject) {
      const shape: any = {};
      const schemaShape = (schema as any).shape;

      for (const key in schemaShape) {
        const field = schemaShape[key];
        if (field instanceof z.ZodString) {
          shape[key] = field.description || 'string';
        } else if (field instanceof z.ZodNumber) {
          shape[key] = field.description || 'number';
        } else if (field instanceof z.ZodBoolean) {
          shape[key] = field.description || 'boolean';
        } else if (field instanceof z.ZodArray) {
          const elementType = this.getFieldDescription(field.element);
          shape[key] = field.description || `array of ${elementType}`;
        } else if (field instanceof z.ZodEnum) {
          const values = field.options;
          shape[key] = field.description || `one of: ${values.join(' | ')}`;
        } else if (field instanceof z.ZodOptional || field instanceof z.ZodNullable) {
          const innerType = field.unwrap();
          shape[key] = `${this.getFieldDescription(innerType)} (optional)`;
        } else if (field instanceof z.ZodAny) {
          shape[key] = field.description || 'any value';
        } else {
          shape[key] = field.description || 'value';
        }
      }

      return shape;
    }

    return {};
  }

  private getFieldDescription(field: any): string {
    if (field instanceof z.ZodString) return 'string';
    if (field instanceof z.ZodNumber) return 'number';
    if (field instanceof z.ZodBoolean) return 'boolean';
    if (field instanceof z.ZodAny) return 'any';
    return 'value';
  }

  async execute(
    input: TInput & {
      messages: ChatMessage[];
      abortSignal?: AbortSignal;
      onUsage?: ChatUsageRecorder;
    },
  ): Promise<TOutput & { usage?: any }> {
    try {
      const systemPrompt = await this.getSystemPrompt(input);
      const userPrompt = this.getUserPrompt(input);
      const tools = this.getTools(input);

      // Append JSON format instructions to system prompt
      const jsonInstructions = this.generateJSONInstructions();
      const conversationHistoryReceipt = this.generateConversationHistoryReceipt(input.messages);

      const fullSystemPrompt = systemPrompt + conversationHistoryReceipt + jsonInstructions;

      // Check if we have messages in the input
      const hasMessages =
        typeof input === 'object' &&
        input !== null &&
        'messages' in input &&
        Array.isArray((input as any).messages);

      const generateConfig: any = {
        model: this.getModel(input),
        system: fullSystemPrompt,
        tools,
        stopWhen: isStepCount(this.maxSteps),
        abortSignal: input.abortSignal,
        // Charge each step as it ends, before any parsing can fail.
        onStepEnd: (step: any) => input.onUsage?.(step.usage),
        ...(this.temperature !== undefined && { temperature: this.temperature }),
      };

      // Add any provider-specific options
      const providerOptions = this.getProviderOptions(input);
      if (providerOptions) {
        generateConfig.providerOptions = providerOptions;
      }

      // Use messages if available, otherwise use prompt
      if (hasMessages) {
        generateConfig.messages = (input as any).messages.filter(
          (msg: any) => msg.content && msg.content.trim() !== '' && msg.role === 'user',
        );
        generateConfig.messages = generateConfig.messages.slice(-1);
      } else {
        generateConfig.prompt = userPrompt;
      }

      const response = await generateText(generateConfig);

      // Log tool calls if monitoring is enabled
      if (this.shouldMonitorToolCalls(input)) {
        this.logToolCalls(response);
      }

      // Extract and validate JSON from response
      const result = this.getJson(response.text);

      // Add usage information to the result
      return {
        ...result,
        usage: response.usage,
      };
    } catch (error) {
      // TODO:: Potentially a good place to catch zod validation errors and retryinh
      throw this.createError(error);
    }
  }

  /**
   * Extract and validate JSON from the response text
   */
  protected getJson(text: string): TOutput {
    // Debug logging to see what the agent actually returned
    console.warn(
      `🔍 ${this.name} agent raw response:`,
      text.substring(0, 500) + (text.length > 500 ? '...' : ''),
    );

    // Try multiple parsing strategies for speed and reliability
    let parsedOutput;
    try {
      // Strategy 1: Direct JSON.parse (fastest)
      parsedOutput = JSON.parse(text);
      console.warn(`✅ ${this.name} agent JSON.parse succeeded`);
    } catch {
      try {
        // Strategy 2: Try parsing after trimming and cleaning
        const cleanedText = text.trim().replace(/^```json\s*|\s*```$/g, '');
        parsedOutput = JSON.parse(cleanedText);
        console.warn(`✅ ${this.name} agent cleaned JSON.parse succeeded`);
      } catch {
        // Strategy 3: Fall back to extractJSON (slower but more robust)
        try {
          parsedOutput = extractJSON(text);
          console.warn(`✅ ${this.name} agent extractJSON succeeded`);
        } catch (error) {
          console.error(`❌ ${this.name} agent failed to parse JSON:`, error);
          console.error(`❌ Response text:`, text);
          throw new Error(`${this.name} agent did not return valid JSON`);
        }
      }
    }

    if (!parsedOutput) {
      console.error('❌ No JSON found in the response');
      console.error(text);
      throw new Error(`${this.name} agent did not return valid JSON`);
    }

    // Debug logging for parsed output
    console.warn(`🔍 ${this.name} agent parsed output:`, JSON.stringify(parsedOutput, null, 2));

    // Validate against schema
    try {
      const validatedOutput = this.outputSchema.parse(parsedOutput);
      console.warn(`✅ ${this.name} agent schema validation succeeded`);
      return validatedOutput;
    } catch (error) {
      console.error(`❌ Failed to validate ${this.name} JSON`, error);
      console.error(`❌ Parsed output was:`, JSON.stringify(parsedOutput, null, 2));
      throw new Error(`Failed to validate ${this.name} JSON: ${error}`);
    }
  }

  protected generateConversationHistoryReceipt(messages: ChatMessage[]): string {
    try {
      const conversationHistory = this.getConversationHistory(messages);

      if (!conversationHistory || conversationHistory.trim() === '') {
        return '';
      }

      return `
      
      ## CONVERSATION HISTORY (FOR CONTEXT ONLY)

      The following is the conversation history leading up to the current question. \n\n
      Use this ONLY for context and understanding. Do NOT attempt to answer previous questions.

      ${conversationHistory}

      ## END OF CONVERSATION HISTORY\n`;
    } catch (error) {
      console.error('Error generating conversation history context', error);
      return '';
    }
  }

  protected abstract getModel(input: TInput): any;
  protected abstract getSystemPrompt(input: TInput): string | Promise<string>;
  protected abstract getUserPrompt(input: TInput): string;
  protected abstract getTools(input: TInput): Record<string, any>;
  protected abstract createError(error: unknown): Error;

  /**
   * Override this method to provide provider-specific options
   */
  protected getProviderOptions(_input: TInput): any {
    return undefined;
  }

  /**
   * Override this method to enable tool call monitoring
   */
  protected shouldMonitorToolCalls(_input: TInput): boolean {
    return false;
  }

  /**
   * Log all tool calls with inputs and outputs from the response
   */
  protected logToolCalls(response: any): void {
    // The response from generateText contains steps array with tool calls
    if (!response.steps || response.steps.length === 0) return;

    for (const step of response.steps) {
      if (step.toolCalls && step.toolCalls.length > 0) {
        for (const call of step.toolCalls) {
          const result = step.toolResults?.find((r: any) => r.toolCallId === call.toolCallId);
          console.warn(
            [
              '🛠️ Tool Call:',
              `  - Name: ${call.toolName}`,
              `  - Input: ${JSON.stringify(call.input, null, 2)}`,
              result ? `  - Output: ${JSON.stringify(result.output, null, 2)}` : undefined,
            ]
              .filter(Boolean)
              .join('\n'),
          );
        }
      }
    }
  }
}
