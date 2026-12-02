// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// Project slugs are alphanumeric with . _ - (longest today is 65 chars), so none alias in storage.
export const PROJECT_SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export const isProjectSlug = (value: unknown): value is string =>
  typeof value === 'string' && PROJECT_SLUG_PATTERN.test(value);

export function requireProjectSlug(value: unknown): string {
  if (!isProjectSlug(value)) {
    throw createError({ statusCode: 400, statusMessage: 'Missing or invalid project' });
  }
  return value;
}
