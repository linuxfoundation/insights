// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import { describe, it, expect, vi } from 'vitest';

import { assertCollectionFieldTypes, assertCollectionTextLengths } from './collection-input';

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

describe('assertCollectionFieldTypes', () => {
  it.each([true, false, undefined])('accepts isPrivate %s', (isPrivate) => {
    expect(() => assertCollectionFieldTypes({ isPrivate })).not.toThrow();
  });

  it.each(['false', 'f', 'no', 'off', '0', 'true', 0, 1, null, {}, []])(
    'rejects isPrivate %j',
    (isPrivate) => {
      expect(() => assertCollectionFieldTypes({ isPrivate })).toThrow(
        expect.objectContaining({ statusCode: 400 }),
      );
    },
  );

  it('accepts string fields and a null description', () => {
    expect(() => assertCollectionFieldTypes({ name: 'List', description: null })).not.toThrow();
  });

  it.each([{ name: 1 }, { name: null }, { description: 1 }, { description: [] }])(
    'rejects %j',
    (body) => {
      expect(() => assertCollectionFieldTypes(body)).toThrow(
        expect.objectContaining({ statusCode: 400 }),
      );
    },
  );
});
