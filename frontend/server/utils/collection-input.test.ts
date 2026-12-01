// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { describe, it, expect, vi } from 'vitest';

import { assertCollectionTextLengths } from './collection-input';

global.createError = vi.fn((error) => error);

describe('assertCollectionTextLengths', () => {
  it('accepts a name and description within the form limits', () => {
    expect(() =>
      assertCollectionTextLengths({ name: 'a'.repeat(50), description: 'b'.repeat(200) }),
    ).not.toThrow();
  });

  it('accepts a body without name or description', () => {
    expect(() => assertCollectionTextLengths({})).not.toThrow();
  });

  it('rejects a name over 50 characters', () => {
    expect(() => assertCollectionTextLengths({ name: 'a'.repeat(51) })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
  });

  it('rejects a description over 200 characters', () => {
    expect(() => assertCollectionTextLengths({ description: 'b'.repeat(201) })).toThrow(
      expect.objectContaining({ statusCode: 400 }),
    );
  });

  it('measures length after trimming', () => {
    expect(() => assertCollectionTextLengths({ name: `  ${'a'.repeat(50)}  ` })).not.toThrow();
  });
});
