// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

import type { Pool } from 'pg';
import { describe, it, expect, vi } from 'vitest';

import { ChatRepository } from './chat.repo';

const makePool = (result: { rows?: unknown[]; rowCount?: number }) => {
  const query = vi.fn().mockResolvedValue({ rows: [], rowCount: 0, ...result });
  return { pool: { query } as unknown as Pool, query };
};

describe('ChatRepository ownership scoping', () => {
  it('updates feedback only on rows the caller created', async () => {
    const { pool, query } = makePool({ rowCount: 0 });
    const updated = await new ChatRepository(pool).updateChatFeedback('r1', 1, 'me@x.org');

    expect(updated).toBe(false);
    expect(query.mock.calls[0][0]).toMatch(/WHERE id = \$2 AND created_by = \$3/);
    expect(query.mock.calls[0][1]).toEqual([1, 'r1', 'me@x.org']);
  });

  it('loads conversation history only for the caller', async () => {
    const { pool, query } = makePool({ rows: [] });
    await new ChatRepository(pool).getChatResponsesByConversation('c1', 'me@x.org');

    expect(query.mock.calls[0][0]).toMatch(/conversation_id = \$1 AND created_by = \$2/);
    expect(query.mock.calls[0][1]).toEqual(['c1', 'me@x.org']);
  });

  it('reads the latest response only for the caller', async () => {
    const { pool, query } = makePool({ rows: [] });
    await new ChatRepository(pool).getLatestChatResponseByConversation('c1', 'me@x.org');

    expect(query.mock.calls[0][0]).toMatch(/conversation_id = \$1 AND created_by = \$2/);
    expect(query.mock.calls[0][1]).toEqual(['c1', 'me@x.org']);
  });

  it('reports a conversation that has rows from another user', async () => {
    const { pool, query } = makePool({ rows: [{ exists: true }] });
    const other = await new ChatRepository(pool).isConversationOwnedByOtherUser('c1', 'me@x.org');

    expect(other).toBe(true);
    expect(query.mock.calls[0][0]).toMatch(/created_by <> \$2/);
    expect(query.mock.calls[0][1]).toEqual(['c1', 'me@x.org']);
  });
});
