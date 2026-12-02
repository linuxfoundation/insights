// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { Pool } from 'pg';

import { OCI_POSTGRES_ROOT_CA } from './oci-postgres-root-ca.js';

export interface PostgresConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  // Local databases run without TLS.
  ssl: boolean;
  // Server-side cap on each statement, in milliseconds; unset means no cap.
  statementTimeoutMs?: number;
}

// pg sets no servername for an IP host, so pass host for Node to check the cert's IP SANs.
export function verifiedSsl(host: string): { ca: string; host: string } {
  return { ca: OCI_POSTGRES_ROOT_CA, host };
}

export function createPostgresPool(config: PostgresConfig): Pool {
  return new Pool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    max: 20,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 2000,
    statement_timeout: config.statementTimeoutMs,
    ssl: config.ssl ? verifiedSsl(config.host) : false,
  });
}

export type { Pool } from 'pg';
