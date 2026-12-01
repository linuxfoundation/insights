// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
// eslint-disable-next-line no-control-regex
const WHITESPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f]/;

/**
 * Returns the value as an http(s) URL, prefixing `https://` when it has no scheme,
 * or null when it is empty, malformed, or uses any other scheme (javascript:, data:, ...).
 */
export const toHttpUrl = (value: unknown): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || WHITESPACE_OR_CONTROL.test(trimmed)) return null;

  const candidate = SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const { protocol, hostname } = new URL(candidate);
    return (protocol === 'http:' || protocol === 'https:') && hostname ? candidate : null;
  } catch {
    return null;
  }
};
