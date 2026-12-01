// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import type { Pool } from 'pg';

import { ChatRepository } from '../repo/chat.repo';

export async function assertConversationOwner(
  pool: Pool,
  userEmail: string,
  conversationId?: string,
): Promise<void> {
  if (!conversationId) return;
  const chatRepo = new ChatRepository(pool);
  if (await chatRepo.isConversationOwnedByOtherUser(conversationId, userEmail)) {
    throw createError({ statusCode: 404, statusMessage: 'Conversation not found' });
  }
}
