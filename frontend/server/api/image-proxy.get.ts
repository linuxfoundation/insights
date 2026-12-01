// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';
import { isIP } from 'node:net';

import { BlockedAddressError, isPublicAddress, publicOnlyLookup } from '../utils/public-address';

const MAX_REDIRECTS = 3;
// Some image hosts (e.g. upload.wikimedia.org) answer 403 to requests without a User-Agent.
const REQUEST_HEADERS = { Accept: 'image/*', 'User-Agent': 'lfx-insights-image-proxy' };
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

const hostNotAllowed = () => createError({ statusCode: 400, statusMessage: 'Host not allowed' });

// IP literals skip DNS lookup, so check them here; names are checked on resolve in publicOnlyLookup.
function assertFetchable(target: URL) {
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    throw createError({ statusCode: 400, statusMessage: 'Unsupported protocol' });
  }
  const host = target.hostname.replace(/^\[|\]$/g, '');
  if (!host || (isIP(host) && !isPublicAddress(host))) throw hostNotAllowed();
}

function get(target: URL, signal: AbortSignal): Promise<IncomingMessage> {
  const send = target.protocol === 'https:' ? httpsGet : httpGet;
  return new Promise((resolve, reject) => {
    // agent: false skips the shared keep-alive pool, so every connection goes through the lookup.
    const options = { signal, lookup: publicOnlyLookup, agent: false, headers: REQUEST_HEADERS };
    send(target, options, resolve).on('error', (err) =>
      reject(err instanceof BlockedAddressError ? hostNotAllowed() : err),
    );
  });
}

// Follows redirects by hand so every hop goes through the same checks as the first request.
async function fetchPublic(target: URL, signal: AbortSignal): Promise<IncomingMessage> {
  for (let hop = 0; ; hop++) {
    assertFetchable(target);
    const res = await get(target, signal);
    const location = res.headers.location;
    if (!res.statusCode || res.statusCode < 300 || res.statusCode >= 400 || !location) return res;
    res.destroy();
    if (hop >= MAX_REDIRECTS) {
      throw createError({ statusCode: 502, statusMessage: 'Too many redirects' });
    }
    target = new URL(location, target);
  }
}

const tooLarge = () => createError({ statusCode: 413, statusMessage: 'Image too large' });

async function readLimited(body: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    total += chunk.byteLength;
    if (total > MAX_BYTES) {
      body.destroy();
      throw tooLarge();
    }
    chunks.push(chunk);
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

  assertFetchable(parsed);

  if (!(await acquireSlot())) {
    setHeader(event, 'Retry-After', 1);
    throw createError({ statusCode: 503, statusMessage: 'Too many image requests' });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const upstream = await fetchPublic(parsed, controller.signal);

    if (!upstream.statusCode || upstream.statusCode < 200 || upstream.statusCode >= 300) {
      throw createError({ statusCode: 502, statusMessage: 'Upstream fetch failed' });
    }

    const contentType = upstream.headers['content-type'] || '';
    if (!contentType.startsWith('image/')) {
      throw createError({ statusCode: 415, statusMessage: 'Not an image' });
    }

    if (Number(upstream.headers['content-length']) > MAX_BYTES) {
      throw tooLarge();
    }

    const buffer = await readLimited(upstream);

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
