// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT
import { describe, it, expect, vi, beforeEach } from 'vitest';

import { executeTextToSqlInstructions } from '../instructions';
import { buildScopedCopilotSql, COPILOT_SQL_ROW_LIMIT } from '../sql-guard';

const mockOfetch = vi.fn();

vi.mock('ofetch', () => ({
  ofetch: (...args: unknown[]) => mockOfetch(...args),
}));

const SEGMENT = 'a9ea3ef1-7f6f-4bb1-838c-c8f042e1fa40';
const scoped = (sql: string) => buildScopedCopilotSql(sql, SEGMENT);
const segmentFilter = `WHERE segmentId = '${SEGMENT}'`;

describe('buildScopedCopilotSql', () => {
  it('narrows allow-listed tables to the project segment and caps rows', () => {
    const out = scoped(
      "SELECT type, count() AS c FROM activityRelations_data_copilot WHERE type = 'x' GROUP BY type LIMIT 100",
    );
    expect(out).toBe(
      `SELECT * FROM (SELECT type, count() AS c FROM (SELECT * FROM activityRelations_data_copilot ${segmentFilter}) AS activityRelations_data_copilot WHERE type = 'x' GROUP BY type LIMIT 100) LIMIT ${COPILOT_SQL_ROW_LIMIT} SETTINGS max_execution_time = 30`,
    );
  });

  it('keeps an existing alias and scopes every joined table', () => {
    const out = scoped(
      'SELECT a.memberId FROM activityRelations_data_copilot a JOIN pull_requests_analyzed AS p ON p.id = a.sourceParentId',
    );
    expect(out).toContain(
      `FROM (SELECT * FROM activityRelations_data_copilot ${segmentFilter}) a JOIN`,
    );
    expect(out).toContain(`JOIN (SELECT * FROM pull_requests_analyzed ${segmentFilter}) AS p ON`);
  });

  it('allows CTEs, subqueries, EXTRACT and the shared activity type catalog', () => {
    const sql =
      'WITH base AS (SELECT memberId, EXTRACT(YEAR FROM timestamp) AS y FROM issues_analyzed) ' +
      'SELECT b.y, t.label FROM base b LEFT JOIN activityTypes t ON t.activityType = b.memberId ' +
      'WHERE b.memberId IN (SELECT memberId FROM base) ORDER BY b.y, t.label';
    const out = scoped(sql);
    expect(out).toContain(
      `FROM (SELECT * FROM issues_analyzed ${segmentFilter}) AS issues_analyzed`,
    );
    expect(out).toContain('LEFT JOIN activityTypes t');
  });

  it('ignores SQL keywords inside string literals', () => {
    expect(() =>
      scoped(
        "SELECT count() FROM activityRelations_data_copilot WHERE channel = 'drop from x; --'",
      ),
    ).not.toThrow();
  });

  it.each([
    ['a table outside the allow-list', 'SELECT * FROM members_sorted'],
    [
      'a joined table outside the allow-list',
      'SELECT * FROM issues_analyzed i JOIN memberIdentities m ON m.memberId = i.id',
    ],
    ['a table inside a subquery', 'SELECT * FROM (SELECT * FROM lfxMemberships)'],
    ['a scalar subquery', 'SELECT (SELECT max(price) FROM lfxMemberships) FROM activityTypes'],
    ['a comma join', 'SELECT * FROM issues_analyzed, members_sorted'],
    ['a comma join after a subquery', 'SELECT * FROM (SELECT 1) x, members_sorted'],
    [
      'a CTE that shadows another table',
      'WITH members_sorted AS (SELECT * FROM members_sorted) SELECT * FROM members_sorted',
    ],
    ['IN with a table name', 'SELECT * FROM issues_analyzed WHERE id IN members_sorted'],
    ['a database-qualified table', 'SELECT * FROM system.tables'],
    ['a table function', "SELECT * FROM url('https://example.com', CSV)"],
    ['a dictionary lookup', "SELECT dictGet('d', 'x', 1) FROM activityTypes"],
    ['a second statement', 'SELECT 1 FROM activityTypes; SELECT 2'],
    ['a comment', 'SELECT 1 FROM activityTypes -- x'],
    ['a quoted identifier', 'SELECT * FROM "members_sorted"'],
    ['a write statement', 'INSERT INTO activityTypes SELECT * FROM activityTypes'],
    ['a SETTINGS override', 'SELECT * FROM activityTypes SETTINGS max_execution_time = 999'],
    ['a FORMAT clause', 'SELECT * FROM activityTypes FORMAT CSV'],
  ])('rejects %s', (_label, sql) => {
    expect(() => scoped(sql)).toThrow(/Query rejected/);
  });

  it('rejects any query when the project segment is unknown', () => {
    expect(() => buildScopedCopilotSql('SELECT * FROM activityTypes', '')).toThrow(
      /Query rejected/,
    );
  });
});

describe('executeTextToSqlInstructions', () => {
  beforeEach(() => {
    mockOfetch.mockReset();
    process.env.NUXT_INSIGHTS_DATA_COPILOT_TINYBIRD_TOKEN = 'token';
  });

  it('sends the scoped query and caps returned rows', async () => {
    mockOfetch.mockResolvedValue({
      data: Array.from({ length: COPILOT_SQL_ROW_LIMIT + 5 }, (_, i) => ({ i })),
    });

    const rows = await executeTextToSqlInstructions(
      'SELECT count() FROM pull_requests_analyzed',
      SEGMENT,
    );

    const body = new URLSearchParams(mockOfetch.mock.calls[0]![1].body);
    expect(body.get('q')).toContain(`(SELECT * FROM pull_requests_analyzed ${segmentFilter})`);
    expect(body.get('q')).toMatch(/ FORMAT JSON$/);
    expect(rows).toHaveLength(COPILOT_SQL_ROW_LIMIT);
  });

  it('does not call Tinybird for a rejected query', async () => {
    await expect(
      executeTextToSqlInstructions('SELECT * FROM members_sorted', SEGMENT),
    ).rejects.toThrow(/Query rejected/);
    expect(mockOfetch).not.toHaveBeenCalled();
  });
});
