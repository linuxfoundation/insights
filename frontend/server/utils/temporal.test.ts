// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
// @vitest-environment node

import { mockNuxtImport } from '@nuxt/test-utils/runtime';
import { defaultPayloadConverter } from '@temporalio/common';
import { decode } from '@temporalio/common/lib/encoding.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  EncryptionCodec,
  createDataConverter,
  getTemporalClient,
  parsePreviousEncryptionKeys,
} from './temporal';

const { config, local, connect, ClientMock } = vi.hoisted(() => ({
  config: {} as Record<string, string>,
  local: { isLocal: false },
  connect: vi.fn(async () => ({})),
  ClientMock: vi.fn(),
}));

vi.mock('./common', () => ({
  get isLocal() {
    return local.isLocal;
  },
}));

vi.mock('@temporalio/client', () => ({
  Connection: { connect },
  Client: ClientMock,
}));

mockNuxtImport('useRuntimeConfig', () => () => config);

const OLD_KEY = 'old-key-0123456789abcdef01234567';
const NEW_KEY = 'new-key-fedcba9876543210fedcba98';

const payload = () => defaultPayloadConverter.toPayload({ hello: 'world' });

describe('parsePreviousEncryptionKeys', () => {
  it('treats an unset value as no previous keys', () => {
    expect(parsePreviousEncryptionKeys('')).toEqual({});
    expect(parsePreviousEncryptionKeys(undefined)).toEqual({});
  });

  it('accepts a JSON string and the object Nuxt parses it into', () => {
    expect(parsePreviousEncryptionKeys(JSON.stringify({ old: OLD_KEY }))).toEqual({ old: OLD_KEY });
    expect(parsePreviousEncryptionKeys({ old: OLD_KEY })).toEqual({ old: OLD_KEY });
  });

  it('rejects malformed values without echoing them', () => {
    for (const value of [`old:${OLD_KEY}`, [OLD_KEY], { old: '' }, { old: 42 }]) {
      expect(() => parsePreviousEncryptionKeys(value)).toThrow(
        'NUXT_TEMPORAL_ENCRYPTION_KEYS_PREVIOUS must be a JSON object',
      );
      expect(() => parsePreviousEncryptionKeys(value)).not.toThrow(OLD_KEY);
    }
  });
});

describe('EncryptionCodec', () => {
  it('decrypts payloads written with a previous key and encrypts new ones with the current key', async () => {
    const [writtenBeforeRotation] = await (
      await EncryptionCodec.create('old', OLD_KEY)
    ).encode([payload()]);
    const rotated = await EncryptionCodec.create('new', NEW_KEY, { old: OLD_KEY });

    const [decrypted] = await rotated.decode([writtenBeforeRotation!]);
    const [writtenAfterRotation] = await rotated.encode([payload()]);

    expect(defaultPayloadConverter.fromPayload(decrypted!)).toEqual({ hello: 'world' });
    expect(decode(writtenAfterRotation!.metadata?.['encryption-key-id'])).toBe('new');
  });

  it('refuses a payload whose key id it does not know', async () => {
    const [writtenBeforeRotation] = await (
      await EncryptionCodec.create('old', OLD_KEY)
    ).encode([payload()]);
    const retired = await EncryptionCodec.create('new', NEW_KEY);

    await expect(retired.decode([writtenBeforeRotation!])).rejects.toThrow(
      'Unable to find key for keyId: old',
    );
  });
});

describe('createDataConverter', () => {
  it('refuses to build a converter without a key or key id', async () => {
    await expect(createDataConverter('current', '', {})).rejects.toThrow(
      'NUXT_TEMPORAL_ENCRYPTION_KEY_ID and NUXT_TEMPORAL_ENCRYPTION_KEY must be set',
    );
    await expect(createDataConverter('', NEW_KEY, {})).rejects.toThrow('must be set');
  });

  it('rejects a malformed key without echoing it', async () => {
    const badKey = 'too-short-key-material';
    const result = createDataConverter('current', badKey, {});
    await expect(result).rejects.toThrow('Temporal encryption keys must be valid AES-GCM keys');
    await expect(createDataConverter('current', NEW_KEY, { old: badKey })).rejects.not.toThrow(
      badKey,
    );
  });

  it('marks encoded payloads binary/encrypted', async () => {
    const converter = await createDataConverter('current', NEW_KEY, {});
    const [encoded] = await converter.payloadCodecs![0]!.encode([payload()]);

    expect(decode(encoded!.metadata?.['encoding'])).toBe('binary/encrypted');
    expect(Buffer.from(encoded!.data!).toString()).not.toContain('world');
  });
});

describe('getTemporalClient', () => {
  beforeEach(() => {
    for (const key of Object.keys(config)) delete config[key];
    Object.assign(config, {
      temporalServerUrl: 'localhost:7233',
      temporalNamespace: 'default',
      temporalEncryptionKeyId: 'local',
      temporalEncryptionKey: '',
      temporalEncryptionKeysPrevious: '',
    });
    local.isLocal = false;
    connect.mockClear();
    ClientMock.mockClear();
  });

  it('refuses to connect on a built server without an encryption key', async () => {
    await expect(getTemporalClient()).rejects.toThrow('must be set');
    expect(connect).not.toHaveBeenCalled();
    expect(ClientMock).not.toHaveBeenCalled();
  });

  it('encrypts under nuxt dev when a key is configured', async () => {
    local.isLocal = true;
    config.temporalEncryptionKey = NEW_KEY;

    await getTemporalClient();

    const { dataConverter } = ClientMock.mock.calls[0]![0];
    const [encoded] = await dataConverter.payloadCodecs[0].encode([payload()]);
    expect(decode(encoded.metadata.encoding)).toBe('binary/encrypted');
  });
});
