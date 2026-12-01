// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { LookupAddress } from 'node:dns';

import { describe, expect, it } from 'vitest';

import { BlockedAddressError, isPublicAddress, publicOnlyLookup } from './public-address';

describe('isPublicAddress', () => {
  it.each([
    '0.0.0.0',
    '10.0.0.1',
    '100.64.0.1',
    '127.0.0.1',
    '169.254.169.254',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::',
    '::1',
    '::ffff:169.254.169.254',
    '::ffff:a9fe:a9fe',
    '64:ff9b::a9fe:a9fe',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'ff02::1',
    '2001::1',
    '2001:db8::1',
    '2002:a9fe:a9fe::1',
    'redis-svc',
    '',
  ])('rejects %s', (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });

  it.each([
    '1.1.1.1',
    '140.82.112.3',
    '172.32.0.1',
    '100.128.0.1',
    '2606:4700::1111',
    '2a00:1450::1',
  ])('accepts %s', (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });
});

function resolve(hostname: string, all: boolean) {
  return new Promise<{ err: Error | null; address: string | LookupAddress[] }>((done) => {
    publicOnlyLookup(hostname, { all }, (err, address) => done({ err, address }));
  });
}

describe('publicOnlyLookup', () => {
  it('refuses a name that resolves to loopback', async () => {
    const { err } = await resolve('localhost', false);
    expect(err).toBeInstanceOf(BlockedAddressError);
  });

  it('returns a public address in both callback shapes', async () => {
    expect((await resolve('1.1.1.1', false)).address).toBe('1.1.1.1');
    expect((await resolve('1.1.1.1', true)).address).toEqual([{ address: '1.1.1.1', family: 4 }]);
  });
});
