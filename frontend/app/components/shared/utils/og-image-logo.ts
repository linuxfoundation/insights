// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { toImageProxySrc } from './url';

// Matches nuxt-og-image's own image fetch timeout, well inside the 8 s render deadline.
const LOGO_FETCH_TIMEOUT_MS = 3000;

// Inlines a logo via the in-process image proxy so nuxt-og-image never fetches it, or retries it over the network.
export const fetchOgImageLogo = async (value: unknown): Promise<string> => {
  const src = toImageProxySrc(value);
  if (!src) return '';
  try {
    const res = await $fetch.raw<ArrayBuffer>(src, {
      responseType: 'arrayBuffer',
      timeout: LOGO_FETCH_TIMEOUT_MS,
    });
    const type = res.headers.get('content-type') ?? '';
    if (!type.startsWith('image/') || !res._data) return '';
    return `data:${type};base64,${Buffer.from(res._data).toString('base64')}`;
  } catch {
    return '';
  }
};
