// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// Same limits as the create and edit collection forms.
export const COLLECTION_NAME_MAX_LENGTH = 50;
export const COLLECTION_DESCRIPTION_MAX_LENGTH = 200;

export function assertCollectionTextLengths(body: { name?: unknown; description?: unknown }): void {
  if (typeof body.name === 'string' && body.name.trim().length > COLLECTION_NAME_MAX_LENGTH) {
    throw createError({
      statusCode: 400,
      statusMessage: `name cannot exceed ${COLLECTION_NAME_MAX_LENGTH} characters`,
    });
  }
  if (
    typeof body.description === 'string' &&
    body.description.trim().length > COLLECTION_DESCRIPTION_MAX_LENGTH
  ) {
    throw createError({
      statusCode: 400,
      statusMessage: `description cannot exceed ${COLLECTION_DESCRIPTION_MAX_LENGTH} characters`,
    });
  }
}

// Postgres reads strings like "false" or "0" as false, so only real booleans may reach the guardrail check.
export function assertCollectionIsPrivate(body: { isPrivate?: unknown }): void {
  if (body.isPrivate !== undefined && typeof body.isPrivate !== 'boolean') {
    throw createError({ statusCode: 400, statusMessage: 'isPrivate must be a boolean' });
  }
}
