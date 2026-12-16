// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';

import { requiredEnv } from './env.js';
import { UnauthorizedError, UpstreamUnavailableError } from './lib/errors.js';
import { count } from './metrics.js';

// The issuer is the token's exact `iss`, trailing slash included; its key set sits under it.
export const authEnv = ['API_AUTH0_ISSUER_URL', 'API_AUTH0_AUDIENCE'] as const;

export const USERNAME_CLAIM = 'http://lfx.dev/claims/username';

// Which token exchange minted the caller's token: the LFX MCP's (ADR-0027) or the Worker's for a
// PAT (ADR-0006). Metrics are tagged with it, so it stays a fixed set rather than the client id.
export type Channel = 'mcp' | 'pat' | 'other' | 'none';

declare module 'fastify' {
  interface FastifyRequest {
    // The caller's LFID from the verified access token; null while auth is disabled.
    username: string | null;
    // `none` until a token's signature is verified, and while auth is disabled.
    channel: Channel;
  }
}

export const authDisabled = () => process.env.API_AUTH_DISABLED === 'true';

// RFC 9068 names the client `client_id`; Auth0 access tokens carry it as `azp`.
export function channelOf(payload: JWTPayload): Exclude<Channel, 'none'> {
  const client = payload.client_id ?? payload.azp;
  if (typeof client !== 'string' || client === '') {
    return 'other';
  }
  if (client === process.env.API_AUTH0_MCP_CLIENT_ID) {
    return 'mcp';
  }
  if (client === process.env.API_AUTH0_PAT_CLIENT_ID) {
    return 'pat';
  }
  return 'other';
}

let remoteKeys: { issuer: string; keys: JWTVerifyGetKey } | undefined;

// Kept per issuer so jose's key cache and refetch cooldown carry across requests.
function auth0Keys(issuer: string): JWTVerifyGetKey {
  if (remoteKeys?.issuer !== issuer) {
    remoteKeys = { issuer, keys: createRemoteJWKSet(new URL('.well-known/jwks.json', issuer)) };
  }
  return remoteKeys.keys;
}

// Failing to fetch or read Auth0's key set is an outage, so it must not read as a bad token.
function isKeySetFailure(err: unknown): boolean {
  return (
    !(err instanceof errors.JOSEError) ||
    err.code === 'ERR_JOSE_GENERIC' ||
    err instanceof errors.JWKSTimeout ||
    err instanceof errors.JWKSInvalid ||
    err instanceof errors.JWKInvalid
  );
}

// A revoked PAT never gets this far: the Worker fails its token exchange (ADR-0006).
type AuthFailure = 'missing' | 'expired' | 'invalid_jwt';

function unauthorized(request: FastifyRequest, reply: FastifyReply, reason: AuthFailure): never {
  count('auth.failures', { reason, channel: request.channel });
  reply.header('www-authenticate', 'Bearer');
  throw new UnauthorizedError();
}

// jose checks the signature before the claims, so these errors carry a payload our tenant signed.
const signedPayloadOf = (err: unknown): JWTPayload | undefined =>
  err instanceof errors.JWTExpired || err instanceof errors.JWTClaimValidationFailed
    ? err.payload
    : undefined;

// Verifies the Auth0 access token the Worker forwards (ADR-0006). `keys` replaces Auth0's key set in tests.
export function authenticate(keys?: JWTVerifyGetKey) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (authDisabled()) {
      return;
    }
    const token = /^Bearer (\S+)$/i.exec(request.headers.authorization ?? '')?.[1];
    if (!token) {
      unauthorized(request, reply, 'missing');
    }

    let username: unknown;
    try {
      const issuer = requiredEnv('API_AUTH0_ISSUER_URL');
      const { payload } = await jwtVerify(token, keys ?? auth0Keys(issuer), {
        issuer,
        audience: requiredEnv('API_AUTH0_AUDIENCE'),
        algorithms: ['RS256'],
      });
      request.channel = channelOf(payload);
      username = payload[USERNAME_CLAIM];
    } catch (err: unknown) {
      if (isKeySetFailure(err)) {
        request.log.error({ err }, 'Access token verification unavailable');
        throw new UpstreamUnavailableError();
      }
      const signed = signedPayloadOf(err);
      if (signed) {
        request.channel = channelOf(signed);
      }
      const code = (err as errors.JOSEError).code;
      request.log.warn({ reason: code }, 'Access token rejected');
      unauthorized(request, reply, code === 'ERR_JWT_EXPIRED' ? 'expired' : 'invalid_jwt');
    }

    if (typeof username !== 'string' || username === '') {
      request.log.warn({ reason: 'missing username claim' }, 'Access token rejected');
      unauthorized(request, reply, 'invalid_jwt');
    }
    request.username = username;
  };
}
