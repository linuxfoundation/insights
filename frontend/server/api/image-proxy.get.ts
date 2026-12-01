// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

const MAX_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const MAX_CONCURRENT_FETCHES = 16;
const MAX_QUEUED_FETCHES = 32;

let activeFetches = 0;
const waiting: Array<() => void> = [];

async function acquireSlot(): Promise<boolean> {
  if (activeFetches < MAX_CONCURRENT_FETCHES) {
    activeFetches++;
    return true;
  }
  if (waiting.length >= MAX_QUEUED_FETCHES) return false;
  // The releasing request hands its slot straight to us, so activeFetches stays as is.
  await new Promise<void>((resolve) => waiting.push(resolve));
  return true;
}

function releaseSlot() {
  const next = waiting.shift();
  if (next) next();
  else activeFetches--;
}

const PRIVATE_HOST_PATTERNS = [
  /^localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\.0\.0\.0$/,
  /^::1$/,
];
const PRIVATE_172 = /^172\.(1[6-9]|2\d|3[0-1])\./;

function isPublicHost(hostname: string): boolean {
  if (!hostname) return false;
  if (PRIVATE_172.test(hostname)) return false;
  return !PRIVATE_HOST_PATTERNS.some((re) => re.test(hostname));
}

const tooLarge = () => createError({ statusCode: 413, statusMessage: 'Image too large' });

async function readLimited(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BYTES) {
      await reader.cancel().catch(() => {});
      throw tooLarge();
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks, total);
}

export default defineEventHandler(async (event) => {
  const { url } = getQuery(event) as { url?: string };
  if (!url || typeof url !== 'string') {
    throw createError({ statusCode: 400, statusMessage: 'Missing url parameter' });
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw createError({ statusCode: 400, statusMessage: 'Invalid url' });
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw createError({ statusCode: 400, statusMessage: 'Unsupported protocol' });
  }
  if (!isPublicHost(parsed.hostname)) {
    throw createError({ statusCode: 400, statusMessage: 'Host not allowed' });
  }

  if (!(await acquireSlot())) {
    setHeader(event, 'Retry-After', 1);
    throw createError({ statusCode: 503, statusMessage: 'Too many image requests' });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const upstream = await fetch(parsed.toString(), {
      signal: controller.signal,
      redirect: 'follow',
      headers: { Accept: 'image/*' },
    });

    if (!upstream.ok || !upstream.body) {
      throw createError({ statusCode: 502, statusMessage: 'Upstream fetch failed' });
    }

    const contentType = upstream.headers.get('content-type') || '';
    if (!contentType.startsWith('image/')) {
      throw createError({ statusCode: 415, statusMessage: 'Not an image' });
    }

    if (Number(upstream.headers.get('content-length')) > MAX_BYTES) {
      throw tooLarge();
    }

    const buffer = await readLimited(upstream.body);

    setHeader(event, 'Content-Type', contentType);
    setHeader(event, 'Cache-Control', 'public, max-age=86400, immutable');
    setHeader(event, 'X-Content-Type-Options', 'nosniff');
    // <img> loads ignore both; opening the URL directly downloads it and never runs script.
    setHeader(event, 'Content-Disposition', 'attachment');
    setHeader(event, 'Content-Security-Policy', "default-src 'none'; sandbox");
    return buffer;
  } catch (err: unknown) {
    if (err && typeof err === 'object' && 'statusCode' in err) throw err;
    throw createError({ statusCode: 502, statusMessage: 'Upstream fetch failed' });
  } finally {
    clearTimeout(timeout);
    // Drops any unread upstream body (rejected responses); a no-op once the body is fully read.
    controller.abort();
    releaseSlot();
  }
});
