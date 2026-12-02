// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { LookupAddress } from 'node:dns';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { BlockedAddressError, isPublicAddress, publicOnlyLookup } from './public-address';

// Stands in for the c-ares resolver: 'hang.test' never answers until cancelled.
const records: Record<string, { v4?: string[]; v6?: string[] }> = {
  'inward.test': { v4: ['10.0.0.5'] },
  'mixed.test': { v4: ['93.184.215.14'], v6: ['::1'] },
  'public.test': { v4: ['93.184.215.14'], v6: ['2606:2800:21f:cb07:6820:80da:af6b:8b2c'] },
};
const created = vi.hoisted(() => ({ resolvers: 0, options: [] as unknown[] }));

vi.mock('node:dns/promises', () => {
  const notFound = () => Object.assign(new Error('queryA ENOTFOUND'), { code: 'ENOTFOUND' });
  class Resolver {
    private cancels: Array<() => void> = [];
    constructor(options: unknown) {
      created.resolvers++;
      created.options.push(options);
    }
    cancel() {
      this.cancels.forEach((c) => c());
    }
    private query(hostname: string, key: 'v4' | 'v6'): Promise<string[]> {
      if (hostname === 'hang.test') {
        return new Promise((_resolve, reject) =>
          this.cancels.push(() =>
            reject(Object.assign(new Error('cancelled'), { code: 'ECANCELLED' })),
          ),
        );
      }
      const found = records[hostname]?.[key];
      return found ? Promise.resolve(found) : Promise.reject(notFound());
    }
    resolve4(hostname: string) {
      return this.query(hostname, 'v4');
    }
    resolve6(hostname: string) {
      return this.query(hostname, 'v6');
    }
  }
  return { Resolver, default: { Resolver } };
});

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
  afterEach(() => vi.useRealTimers());

  it('refuses a name that resolves to a private address', async () => {
    const { err } = await resolve('inward.test', false);
    expect(err).toBeInstanceOf(BlockedAddressError);
  });

  it('refuses a name when any of its addresses is non-public', async () => {
    const { err } = await resolve('mixed.test', true);
    expect(err).toBeInstanceOf(BlockedAddressError);
  });

  it('passes a resolver error through', async () => {
    const { err } = await resolve('missing.test', false);
    expect(err).toMatchObject({ code: 'ENOTFOUND' });
  });

  it('returns every public address in both callback shapes', async () => {
    expect((await resolve('public.test', false)).address).toBe('93.184.215.14');
    expect((await resolve('public.test', true)).address).toEqual([
      { address: '93.184.215.14', family: 4 },
      { address: '2606:2800:21f:cb07:6820:80da:af6b:8b2c', family: 6 },
    ]);
  });

  it('returns an IP literal as is', async () => {
    expect((await resolve('1.1.1.1', true)).address).toEqual([{ address: '1.1.1.1', family: 4 }]);
  });

  it('gives up on a name server that never answers', async () => {
    vi.useFakeTimers();
    const pending = resolve('hang.test', false);
    await vi.advanceTimersByTimeAsync(3000);

    expect((await pending).err).toMatchObject({ code: 'ECANCELLED' });
  });

  it('uses a per-lookup resolver with a bounded timeout', async () => {
    const before = created.resolvers;
    await resolve('public.test', false);
    expect(created.resolvers).toBe(before + 1);
    expect(created.options.at(-1)).toEqual({ timeout: 1000, tries: 2 });
  });
});
