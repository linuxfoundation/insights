// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { LanguageModel } from 'ai';
import { describe, it, expect, vi } from 'vitest';

import { AuditorAgent } from '../agents/auditor';
import { generateDataSummary } from '../utils/data-summary';

const { mockGenerateText } = vi.hoisted(() => ({ mockGenerateText: vi.fn() }));
vi.mock('ai', () => ({
  generateText: (...args: unknown[]) => mockGenerateText(...args),
  isStepCount: () => () => false,
}));

describe('agent token usage', () => {
  it('charges each model step before parsing, so a failed parse is still counted', async () => {
    const onUsage = vi.fn();
    const abortSignal = new AbortController().signal;
    mockGenerateText.mockImplementation(async (config) => {
      await config.onStepEnd({ usage: { inputTokens: 900, outputTokens: 100 } });
      return { text: 'not json', usage: { inputTokens: 900, outputTokens: 100 }, steps: [] };
    });

    await expect(
      new AuditorAgent().execute({
        model: {} as LanguageModel,
        messages: [{ role: 'user', content: 'how many commits?' }],
        originalQuestion: 'how many commits?',
        reformulatedQuestion: 'commit count',
        dataSummary: generateDataSummary([{ n: 1 }]),
        attemptNumber: 0,
        abortSignal,
        onUsage,
      }),
    ).rejects.toThrow();

    expect(onUsage).toHaveBeenCalledWith({ inputTokens: 900, outputTokens: 100 });
    expect(mockGenerateText.mock.calls[0]![0].abortSignal).toBe(abortSignal);
  });
});
