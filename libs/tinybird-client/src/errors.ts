// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

export class TinybirdClientError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'TinybirdClientError';
  }
}

export class TinybirdQueueFullError extends TinybirdClientError {
  constructor() {
    super(503, 'Tinybird request queue full — try again shortly');
    this.name = 'TinybirdQueueFullError';
  }
}

export class TinybirdQueueTimeoutError extends TinybirdClientError {
  constructor() {
    super(503, 'Tinybird request queue timeout — try again shortly');
    this.name = 'TinybirdQueueTimeoutError';
  }
}

export class TinybirdProjectNotFoundError extends TinybirdClientError {
  constructor(project: string) {
    super(404, `Project not found: ${project}`);
    this.name = 'TinybirdProjectNotFoundError';
  }
}

export class TinybirdEmptyScopeError extends TinybirdClientError {
  constructor(key: string) {
    super(400, `Empty ${key} parameter`);
    this.name = 'TinybirdEmptyScopeError';
  }
}

export class TinybirdInvalidResponseError extends TinybirdClientError {
  constructor(message = 'Invalid response from Tinybird') {
    super(502, message);
    this.name = 'TinybirdInvalidResponseError';
  }
}

export class TinybirdUnavailableError extends TinybirdClientError {
  constructor(message = 'Tinybird is currently unavailable', options?: ErrorOptions) {
    super(503, message, options);
    this.name = 'TinybirdUnavailableError';
  }
}
