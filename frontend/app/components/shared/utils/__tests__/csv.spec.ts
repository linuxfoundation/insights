// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, it, expect } from 'vitest';

import { csvCell, toCsv } from '../csv';

describe('csvCell', () => {
  it.each(['=1+1', '+1+cmd', '-1+1', "-2+3+cmd|' /C calc'!A0", '@SUM(A1)', '\tx', '\rx'])(
    'neutralises %j',
    (value) => {
      expect(csvCell(value)).toBe(`"'${value}"`);
    },
  );

  it('keeps a formula payload inert and escapes its quotes', () => {
    expect(csvCell('=HYPERLINK("https://example","x")')).toBe(
      `"'=HYPERLINK(""https://example"",""x"")"`,
    );
  });

  it('leaves numeric strings as numbers', () => {
    expect(csvCell('-5')).toBe('"-5"');
    expect(csvCell('+1.5e3')).toBe('"+1.5e3"');
  });

  it('neutralises array values that stringify to a formula', () => {
    expect(csvCell(['=1+1', 'x'])).toBe(`"'=1+1,x"`);
  });

  it('quotes plain values, numbers and empty values', () => {
    expect(csvCell('kubernetes')).toBe('"kubernetes"');
    expect(csvCell(42)).toBe('"42"');
    expect(csvCell(-3)).toBe('"-3"');
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
  });
});

describe('toCsv', () => {
  it('neutralises headers and cells and quotes every field', () => {
    const csv = toCsv([
      { name: '=1+1', '=cmd': 5 },
      { name: 'plain', '=cmd': null },
    ]);
    expect(csv).toBe(`"name","'=cmd"\r\n"'=1+1","5"\r\n"plain",""`);
  });

  it('returns an empty string for no rows', () => {
    expect(toCsv([])).toBe('');
  });
});
