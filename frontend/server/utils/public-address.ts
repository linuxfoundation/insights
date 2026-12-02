// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { LookupAddress, LookupOptions } from 'node:dns';
import { Resolver } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

const blockedV4 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  blockedV4.addSubnet(network, prefix, 'ipv4');
}

// Only global unicast IPv6 passes, which leaves out loopback, unspecified, IPv4-mapped, NAT64,
// unique-local, link-local and multicast.
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');

// Teredo, documentation and 6to4 sit inside 2000::/3 but can tunnel to arbitrary IPv4.
const blockedV6 = new BlockList();
blockedV6.addSubnet('2001::', 32, 'ipv6');
blockedV6.addSubnet('2001:db8::', 32, 'ipv6');
blockedV6.addSubnet('2002::', 16, 'ipv6');

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedV4.check(address, 'ipv4');
  if (family === 6) return globalV6.check(address, 'ipv6') && !blockedV6.check(address, 'ipv6');
  return false;
}

export class BlockedAddressError extends Error {
  constructor(hostname: string) {
    super(`${hostname} resolves to a non-public address`);
  }
}

type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address: string | LookupAddress[],
  family?: number,
) => void;

// c-ares answers off the libuv thread pool; the overall cap bounds name servers that never reply.
const RESOLVER_OPTIONS = { timeout: 1000, tries: 2 };
const LOOKUP_TIMEOUT_MS = 3000;

async function resolveAll(hostname: string, family: number | undefined): Promise<LookupAddress[]> {
  if (isIP(hostname)) return [{ address: hostname, family: isIP(hostname) }];
  const resolver = new Resolver(RESOLVER_OPTIONS);
  const timer = setTimeout(() => resolver.cancel(), LOOKUP_TIMEOUT_MS);
  try {
    const [v4, v6] = await Promise.allSettled([
      family === 6 ? Promise.resolve([]) : resolver.resolve4(hostname),
      family === 4 ? Promise.resolve([]) : resolver.resolve6(hostname),
    ]);
    const addresses = [
      ...(v4.status === 'fulfilled' ? v4.value.map((address) => ({ address, family: 4 })) : []),
      ...(v6.status === 'fulfilled' ? v6.value.map((address) => ({ address, family: 6 })) : []),
    ];
    if (!addresses.length && v4.status === 'rejected') throw v4.reason;
    if (!addresses.length && v6.status === 'rejected') throw v6.reason;
    return addresses;
  } finally {
    clearTimeout(timer);
  }
}

// Drop-in `lookup` for net/http: the socket connects only to addresses that passed the check.
export function publicOnlyLookup(
  hostname: string,
  options: LookupOptions,
  callback: LookupCallback,
): void {
  resolveAll(hostname, typeof options.family === 'number' ? options.family : undefined).then(
    (addresses) => {
      if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) {
        return callback(new BlockedAddressError(hostname), '');
      }
      if (options.all) return callback(null, addresses);
      return callback(null, addresses[0]!.address, addresses[0]!.family);
    },
    (err: NodeJS.ErrnoException) => callback(err, ''),
  );
}
