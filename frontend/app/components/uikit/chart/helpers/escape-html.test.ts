// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, expect, it } from 'vitest';

import { escapeHtml } from './escape-html';

describe('escapeHtml', () => {
  it('escapes markup so it renders as text', () => {
    expect(escapeHtml('Foo<img src=x onerror="alert(1)">')).toBe(
      'Foo&lt;img src=x onerror=&quot;alert(1)&quot;&gt;',
    );
    expect(escapeHtml(`a & b's`)).toBe('a &amp; b&#39;s');
  });

  it('leaves plain text and emoji untouched', () => {
    expect(escapeHtml('🇺🇸 United States')).toBe('🇺🇸 United States');
  });

  it('stringifies missing and non-string values', () => {
    expect(escapeHtml(undefined)).toBe('');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(42)).toBe('42');
  });
});
