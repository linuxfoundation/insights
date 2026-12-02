// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// A colon followed by a digit is a host:port, not a scheme.
const SCHEME = /^[a-z][a-z0-9+.-]*:(?!\d)/i;
// eslint-disable-next-line no-control-regex
const WHITESPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f]/;

// Returns an http(s) URL (adding https:// when scheme-less), or null for any other scheme.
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

// Routes a remote image through /api/image-proxy (allow-listed hosts, size and time caps).
export const toImageProxySrc = (value: unknown): string => {
  const url = toHttpUrl(value);
  return url ? `/api/image-proxy?url=${encodeURIComponent(url)}` : '';
};
