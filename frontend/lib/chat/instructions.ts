// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
/* eslint-disable @typescript-eslint/no-explicit-any */
import { ofetch } from 'ofetch';

import { evaluateFormula } from './formula';
import {
  assertCopilotPipe,
  CopilotPipeRejectedError,
  type CopilotPipeScope,
  fetchCopilotPipe,
} from './pipe-guard';
import {
  buildScopedCopilotSql,
  COPILOT_SQL_MAX_EXECUTION_SECONDS,
  COPILOT_SQL_ROW_LIMIT,
} from './sql-guard';
import type { OutputColumn, PipeInstructions, TextToSqlInstructions } from './types';

function computeFormulaColumn(
  column: Extract<OutputColumn, { type: 'formula' }>,
  variables: Record<string, any>,
): number | null {
  const value = evaluateFormula(column.formula, variables);
  if (value === null) {
    console.error(`Formula for column ${column.name} is not a supported arithmetic expression`);
  }
  return value;
}

// Bounds on a model-written plan, so combining results stays linear in capped rows.
export const MAX_PLAN_PIPES = 5;
export const MAX_PLAN_OUTPUT_COLUMNS = 50;
export const MAX_FORMULA_DEPENDENCIES = 10;

const assertPlanSize = (instructions: PipeInstructions) => {
  const tooLarge =
    instructions.pipes.length > MAX_PLAN_PIPES ||
    instructions.output.length > MAX_PLAN_OUTPUT_COLUMNS ||
    instructions.output.some(
      (col) => col.type === 'formula' && col.dependencies.length > MAX_FORMULA_DEPENDENCIES,
    );
  if (tooLarge) {
    throw new CopilotPipeRejectedError(
      `Pipe rejected: plans may use at most ${MAX_PLAN_PIPES} pipes, ${MAX_PLAN_OUTPUT_COLUMNS} output columns and ${MAX_FORMULA_DEPENDENCIES} dependencies per formula`,
    );
  }
};

// First row per weekday, so date alignment is one map lookup instead of a scan per row.
const rowsByWeekday = (rows: any[], dateOf: (row: any) => unknown): Map<number, any> => {
  const byDay = new Map<number, any>();
  for (const row of rows) {
    const day = new Date(dateOf(row) as any).getDay();
    if (!Number.isNaN(day) && !byDay.has(day)) byDay.set(day, row);
  }
  return byDay;
};

// Function to execute pipe instructions and combine results
export async function executePipeInstructions(
  instructions: PipeInstructions,
  scope: CopilotPipeScope,
  signal?: AbortSignal,
): Promise<any[]> {
  // Reject the whole plan before any request if it names a pipe outside the allow-list.
  for (const pipeInstruction of instructions.pipes) assertCopilotPipe(pipeInstruction.name);
  assertPlanSize(instructions);

  const pipeResults: Record<string, any[]> = {};

  for (const pipeInstruction of instructions.pipes) {
    try {
      pipeResults[pipeInstruction.id] = await fetchCopilotPipe(
        pipeInstruction.name,
        pipeInstruction.inputs,
        scope,
        signal,
      );
    } catch (error) {
      if (error instanceof CopilotPipeRejectedError) throw error;
      signal?.throwIfAborted();
      console.error(`Error executing pipe ${pipeInstruction.name}:`, error);
      pipeResults[pipeInstruction.id] = [];
    }
  }

  // Combine the results according to the output instructions
  const combinedData: any[] = [];

  // Find the maximum number of rows across all pipes
  let maxRows = 0;
  for (const pipeId of Object.keys(pipeResults)) {
    maxRows = Math.max(maxRows, pipeResults[pipeId]?.length || 0);
  }

  // Check if this is a date-based join (for time comparisons)
  const hasDateBasedJoin = instructions.output.some(
    (col) =>
      col.type === 'formula' &&
      col.dependencies.length > 1 &&
      col.dependencies.some(
        (dep) =>
          dep.sourceColumn.toLowerCase().includes('date') ||
          dep.sourceColumn.toLowerCase().includes('time'),
      ),
  );

  if (hasDateBasedJoin) {
    // Handle date-based joins for time comparisons (e.g., week-over-week)
    const primaryPipeId = instructions.output.find((col) => col.type === 'direct')?.pipeId;
    if (primaryPipeId) {
      const primaryData = pipeResults[primaryPipeId] || [];
      const dateColumn = instructions.output.find(
        (col) => col.type === 'direct' && col.sourceColumn.toLowerCase().includes('date'),
      ) as { type: 'direct'; sourceColumn: string } | undefined;
      const indexes = new Map<string, Map<number, any>>();
      const indexFor = (pipeId: string, key: string, dateOf: (row: any) => unknown) => {
        const cacheKey = `${pipeId}\u0000${key}`;
        let index = indexes.get(cacheKey);
        if (!index) {
          index = rowsByWeekday(pipeResults[pipeId] || [], dateOf);
          indexes.set(cacheKey, index);
        }
        return index;
      };

      for (let i = 0; i < primaryData.length; i++) {
        const row: Record<string, any> = {};
        const primaryRow = primaryData[i];

        // Get the date from primary row for alignment
        const primaryDate = primaryRow[dateColumn?.sourceColumn || 'startDate'];
        const primaryDay = new Date(primaryDate).getDay();

        for (const outputColumn of instructions.output) {
          if (outputColumn.type === 'direct') {
            // Direct column mapping from primary pipe
            if (outputColumn.pipeId === primaryPipeId) {
              row[outputColumn.name] = primaryRow[outputColumn.sourceColumn];
            } else {
              // For other pipes, find the first row on the same day of week
              const dateKey = outputColumn.sourceColumn.toLowerCase().includes('date')
                ? outputColumn.sourceColumn
                : 'startDate';
              const matchingRow = indexFor(
                outputColumn.pipeId,
                `col:${dateKey}`,
                (r) => r[dateKey],
              ).get(primaryDay);
              row[outputColumn.name] = matchingRow ? matchingRow[outputColumn.sourceColumn] : null;
            }
          } else if (outputColumn.type === 'formula') {
            // Formula column - compute value from dependencies with date alignment
            const variables: Record<string, any> = {};

            // Gather all dependency values with date alignment
            for (const dep of outputColumn.dependencies) {
              if (dep.pipeId === primaryPipeId) {
                // Use primary row data
                variables[dep.variable] = primaryRow[dep.sourceColumn];
              } else {
                // Find the first row on the same day of week in the other pipe
                const matchingRow = indexFor(
                  dep.pipeId,
                  'dep',
                  (r) => r['startDate'] || r['date'] || Object.values(r)[0],
                ).get(primaryDay);
                variables[dep.variable] = matchingRow ? matchingRow[dep.sourceColumn] : null;
              }
            }

            row[outputColumn.name] = computeFormulaColumn(outputColumn, variables);
          }
        }

        combinedData.push(row);
      }
    }
  } else {
    // Original row-by-row logic for non-date-based joins
    for (let i = 0; i < maxRows; i++) {
      const row: Record<string, any> = {};

      for (const outputColumn of instructions.output) {
        if (outputColumn.type === 'direct') {
          // Direct column mapping
          const pipeData = pipeResults[outputColumn.pipeId];
          if (pipeData && pipeData[i]) {
            row[outputColumn.name] = pipeData[i][outputColumn.sourceColumn];
          } else {
            row[outputColumn.name] = null;
          }
        } else if (outputColumn.type === 'formula') {
          // Formula column - compute value from dependencies
          const variables: Record<string, any> = {};

          // Gather all dependency values
          for (const dep of outputColumn.dependencies) {
            const pipeData = pipeResults[dep.pipeId];
            if (pipeData && pipeData[i]) {
              variables[dep.variable] = pipeData[i][dep.sourceColumn];
            } else {
              variables[dep.variable] = null;
            }
          }

          row[outputColumn.name] = computeFormulaColumn(outputColumn, variables);
        }
      }

      combinedData.push(row);
    }
  }

  return combinedData;
}

// Function to execute a SQL query via TinyBird's Query API
export async function executeTextToSqlInstructions(
  query: TextToSqlInstructions,
  segmentId: string,
  signal?: AbortSignal,
): Promise<any[]> {
  const tinybirdBaseUrl = process.env.NUXT_TINYBIRD_BASE_URL;
  const tinybirdToken = process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN;

  if (!tinybirdToken) {
    throw new Error('Tinybird token is not defined');
  }

  try {
    // Execute the SQL query via TinyBird's Query API
    // TinyBird expects the query as URL-encoded form data
    const params = new URLSearchParams();
    const finalQuery = `${buildScopedCopilotSql(query, segmentId)} FORMAT JSON`;
    params.append('q', finalQuery);

    const response = await ofetch(`${tinybirdBaseUrl}/v0/sql`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${tinybirdToken}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      timeout: (COPILOT_SQL_MAX_EXECUTION_SECONDS + 5) * 1000,
      signal:
        signal &&
        AbortSignal.any([
          signal,
          AbortSignal.timeout((COPILOT_SQL_MAX_EXECUTION_SECONDS + 5) * 1000),
        ]),
    });

    // TinyBird SQL API response format has data array
    return (response.data || []).slice(0, COPILOT_SQL_ROW_LIMIT);
  } catch (error: any) {
    console.error('❌ Error executing SQL query:', error);
    // Log more details about the error
    if (error.data) {
      console.error('Error response data:', error.data);
    }
    if (error.response) {
      console.error('Error response:', error.response);
    }
    throw error;
  }
}
