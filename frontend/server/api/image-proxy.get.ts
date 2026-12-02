// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';
import { isIP } from 'node:net';

import type { H3Event } from 'h3';

import { isAllowedImageUrl } from '../utils/image-proxy-hosts';
import { publicOnlyLookup } from '../utils/public-address';
import { getClientIp } from '../utils/rate-limiter';

const MAX_REDIRECTS = 3;
// Some image hosts (e.g. upload.wikimedia.org) answer 403 to requests without a User-Agent.
const REQUEST_HEADERS = { Accept: 'image/*', 'User-Agent': 'lfx-insights-image-proxy' };
const MAX_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 8000;
const MAX_CONCURRENT_FETCHES = 16;
const MAX_QUEUED_FETCHES = 32;
// Pool fetches one client may hold; its extra requests wait outside the pool, up to a limit.
const MAX_FETCHES_PER_CLIENT = 4;
const MAX_WAITING_PER_CLIENT = 12;

let activeFetches = 0;
const waiting: Array<() => void> = [];
const clients = new Map<string, { held: number; waiting: Array<() => void> }>();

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

// One IPv6 holder controls a whole /64, so it counts as one client.
function ipv6Prefix(ip: string): string {
  const [head = '', tail] = ip.split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const rest = tail ? tail.split(':') : [];
    groups.push(...Array(Math.max(0, 8 - groups.length - rest.length)).fill('0'), ...rest);
  }
  return `${groups
    .slice(0, 4)
    .map((g) => parseInt(g, 16).toString(16))
    .join(':')}::/64`;
}

// In-process calls (OG image logos) have no socket address and are paced by the /_og rate rule.
function clientKey(event: H3Event): string | null {
  const ip = getClientIp(event);
  if (ip === 'unknown') return null;
  return isIP(ip) === 6 ? ipv6Prefix(ip) : ip;
}

async function acquireClient(client: string | null): Promise<boolean> {
  if (!client) return true;
  let entry = clients.get(client);
  if (!entry) clients.set(client, (entry = { held: 0, waiting: [] }));
  if (entry.held < MAX_FETCHES_PER_CLIENT) {
    entry.held++;
    return true;
  }
  if (entry.waiting.length >= MAX_WAITING_PER_CLIENT) return false;
  // Same hand-over as acquireSlot: held stays as is.
  await new Promise<void>((resolve) => entry.waiting.push(resolve));
  return true;
}

function releaseClient(client: string | null) {
  const entry = client ? clients.get(client) : undefined;
  if (!entry) return;
  const next = entry.waiting.shift();
  if (next) next();
  else if (--entry.held === 0) clients.delete(client!);
}

const tooBusy = (event: H3Event) => {
  setHeader(event, 'Retry-After', 1);
  return createError({ statusCode: 503, statusMessage: 'Too many image requests' });
};

// Every upstream outcome other than a served image gets this, so callers learn nothing about remote hosts.
const upstreamFailed = () =>
  createError({ statusCode: 502, statusMessage: 'Upstream fetch failed' });

function get(target: URL, signal: AbortSignal): Promise<IncomingMessage> {
  const send = target.protocol === 'https:' ? httpsGet : httpGet;
  return new Promise((resolve, reject) => {
    // agent: false skips the shared keep-alive pool, so every connection goes through the lookup.
    const options = { signal, lookup: publicOnlyLookup, agent: false, headers: REQUEST_HEADERS };
    send(target, options, resolve).on('error', reject);
  });
}

// Follows redirects by hand so every hop goes through the same checks as the first request.
async function fetchPublic(target: URL, signal: AbortSignal): Promise<IncomingMessage> {
  for (let hop = 0; ; hop++) {
    if (!isAllowedImageUrl(target)) throw new Error('Redirect target not allowed');
    const res = await get(target, signal);
    const location = res.headers.location;
    if (!res.statusCode || res.statusCode < 300 || res.statusCode >= 400 || !location) return res;
    res.destroy();
    if (hop >= MAX_REDIRECTS) throw new Error('Too many redirects');
    target = new URL(location, target);
  }
}

async function readLimited(body: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of body as AsyncIterable<Buffer>) {
    total += chunk.byteLength;
    if (total > MAX_BYTES) {
      body.destroy();
      throw new Error('Image too large');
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

  // Decided from the url text alone, so it reveals nothing about the network.
  if (!isAllowedImageUrl(parsed)) {
    throw createError({ statusCode: 400, statusMessage: 'Url not allowed' });
  }

  const client = clientKey(event);
  if (!(await acquireClient(client))) throw tooBusy(event);

  if (!(await acquireSlot())) {
    releaseClient(client);
    throw tooBusy(event);
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const upstream = await fetchPublic(parsed, controller.signal);

    if (!upstream.statusCode || upstream.statusCode < 200 || upstream.statusCode >= 300) {
      throw new Error(`Upstream status ${upstream.statusCode}`);
    }

    const contentType = upstream.headers['content-type'] || '';
    if (!contentType.startsWith('image/')) throw new Error('Not an image');

    if (Number(upstream.headers['content-length']) > MAX_BYTES) {
      throw new Error('Image too large');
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
    // Callers see one answer; the real cause stays in the server log.
    console.warn(`image-proxy: ${err instanceof Error ? err.message : String(err)}`);
    throw upstreamFailed();
  } finally {
    clearTimeout(timeout);
    // Drops any unread upstream body (rejected responses); a no-op once the body is fully read.
    controller.abort();
    releaseSlot();
    releaseClient(client);
  }
});
