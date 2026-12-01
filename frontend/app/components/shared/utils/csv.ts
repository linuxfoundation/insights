// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

const FORMULA_PREFIX = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?\d+(\.\d+)?(e[+-]?\d+)?$/i;

// Prefix a quote so spreadsheets read formula-like text as a literal (CWE-1236).
const neutralise = (text: string): string =>
  FORMULA_PREFIX.test(text) && !PLAIN_NUMBER.test(text) ? `'${text}` : text;

export const csvCell = (value: unknown): string => {
  if (value === undefined || value === null) return '""';
  const text =
    typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : neutralise(String(value));
  return `"${text.replace(/"/g, '""')}"`;
};

export const toCsv = (rows: Record<string, unknown>[]): string => {
  const keys = Object.keys(rows[0] || {});
  return [
    keys.map((key) => csvCell(key)).join(','),
    ...rows.map((row) => keys.map((key) => csvCell(row[key])).join(',')),
  ].join('\r\n');
};
