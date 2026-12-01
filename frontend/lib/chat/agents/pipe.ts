// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
/* eslint-disable @typescript-eslint/no-explicit-any */
// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { pipePrompt } from '../prompts/pipe';
import type { PipeOutput, PipeAgentInput } from '../types';
import { pipeOutputSchema } from '../types';
import { BaseAgent } from './base-agent';

export class PipeAgent extends BaseAgent<PipeAgentInput, PipeOutput> {
  readonly name = 'Pipe';
  readonly outputSchema = pipeOutputSchema;
  readonly temperature = undefined;
  readonly maxSteps = 10;

  protected getModel(input: PipeAgentInput): any {
    return input.model;
  }

  protected getSystemPrompt(input: PipeAgentInput): string {
    const prompt = pipePrompt(
      input.date,
      input.projectName,
      input.pipe,
      input.parametersString,
      input.segmentId,
      input.reformulatedQuestion,
      input.toolNames,
    );
    return prompt;
  }

  protected getUserPrompt(_input: PipeAgentInput): string {
    // Not used when messages are provided, but required by base class
    return _input.reformulatedQuestion;
  }

  protected getTools(input: PipeAgentInput): Record<string, any> {
    return input.tools;
  }

  protected createError(error: unknown): Error {
    if (error instanceof Error) {
      return new Error(`Pipe agent error: ${error.message}`);
    }
    return new Error(`Pipe agent error: ${String(error)}`);
  }
}
