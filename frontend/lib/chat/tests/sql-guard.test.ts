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
const segmentFilter = `AS __scope WHERE __scope.segmentId = '${SEGMENT}'`;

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

  it('strips comments and accepts format() and IN lists', () => {
    const out = scoped(
      "-- top contributors\nSELECT format('{} {}', type, platform) AS label, count() AS total " +
        "FROM activityRelations_data_copilot /* scoped */ WHERE type IN ('a', 'b') AND platform NOT IN ('x') GROUP BY label",
    );
    expect(out).not.toContain('--');
    expect(out).toContain(`FROM (SELECT * FROM activityRelations_data_copilot ${segmentFilter})`);
  });

  it('accepts scalar helpers and subqueries inside IN lists', () => {
    const out = scoped(
      'SELECT count() FROM issues_analyzed WHERE toYear(openedAt) IN (toYear(today()), toYear(today()) - 1) ' +
        "AND id IN ((SELECT id FROM issues_analyzed)) AND state IN ('open', NULL) AND 2 IN (1e5, -1, 2.5) AND toDate(openedAt) IN (today() - INTERVAL 1 DAY)",
    );
    expect(out.match(/__scope.segmentId = /g)).toHaveLength(2);
  });

  it('reads a backslash-escaped line break as part of the string', () => {
    const out = scoped("SELECT 'x\\\n' AS a FROM issues_analyzed WHERE 'q' = 'q'");
    expect(out).toContain(`FROM (SELECT * FROM issues_analyzed ${segmentFilter})`);
  });

  it('qualifies the segment filter so a WITH alias named segmentId cannot replace it', () => {
    const out = scoped(`WITH '${SEGMENT}' AS segmentId SELECT count() FROM pull_requests_analyzed`);
    expect(out).toContain(
      `FROM pull_requests_analyzed AS __scope WHERE __scope.segmentId = '${SEGMENT}'`,
    );
  });

  it('keeps non-ASCII text inside string literals', () => {
    expect(() => scoped("SELECT count() FROM activityTypes WHERE label = 'Zürich'")).not.toThrow();
  });

  it('accepts USING lists, WITH FILL ranges and the in() function form', () => {
    const using = scoped(
      'SELECT count() FROM issues_analyzed a JOIN pull_requests_analyzed p USING id, segmentId',
    );
    expect(using.match(/__scope.segmentId = /g)).toHaveLength(2);
    expect(() =>
      scoped(
        "SELECT toDate(openedAt) AS d, count() AS c FROM issues_analyzed GROUP BY d ORDER BY d WITH FILL FROM toDate('2024-01-01') TO today()",
      ),
    ).not.toThrow();
    expect(() =>
      scoped("SELECT count() FROM issues_analyzed WHERE in(state, ('open', 'closed'))"),
    ).not.toThrow();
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
    [
      'a CTE defined in a nested scope',
      'SELECT (WITH members_sorted AS (SELECT 1) SELECT 1) AS z, * FROM members_sorted',
    ],
    [
      'a nested CTE that would unscope a project table',
      'SELECT (WITH issues_analyzed AS (SELECT 1) SELECT 1) AS z, * FROM issues_analyzed',
    ],
    [
      'a WINDOW name used as a table',
      'SELECT * FROM (SELECT count() OVER w FROM activityTypes WINDOW w AS (ORDER BY 1), members_sorted AS (ORDER BY 1)) x JOIN members_sorted ON 1',
    ],
    ['a UNION', 'WITH m AS (SELECT 1) SELECT * FROM m UNION ALL SELECT * FROM members_sorted'],
    ['a heredoc string', "SELECT $$'$$ AS x FROM members_sorted WHERE 'a'='a'"],
    ['a quote inside a quoted alias', `SELECT 1 AS "'" FROM members_sorted WHERE 'a'='a'`],
    [
      'IN with a parenthesized table',
      'SELECT * FROM issues_analyzed WHERE (1, 2) IN (members_sorted)',
    ],
    ['the in() function with a table', 'SELECT * FROM issues_analyzed WHERE in(1, members_sorted)'],
    ['globalIn with a table', 'SELECT * FROM activityTypes WHERE globalIn(1, issues_analyzed)'],
    [
      'an alias named array before a JOIN',
      'SELECT * FROM activityTypes AS array JOIN members_sorted ON 1',
    ],
    ['a parenthesized table name', 'SELECT * FROM (members_sorted)'],
    ['the file function', "SELECT file('x') FROM activityTypes"],
    ['a quoted identifier', 'SELECT * FROM "members_sorted"'],
    ['a quoted qualified table', 'SELECT * FROM "system"."tables"'],
    ['a quoted function call', `SELECT "file"('x') FROM activityTypes`],
    [
      'an escaped quote in a quoted name',
      `SELECT count() AS "a\\"'b" FROM issues_analyzed WHERE 'x' = 'x'`,
    ],
    ['a quoted table glued to FROM', 'SELECT * FROM"issues_analyzed"'],
    ['a quoted table glued to JOIN', 'SELECT * FROM activityTypes t JOIN"members_sorted" m ON 1'],
    [
      'a quoted CTE name matching a quoted table',
      'WITH "aaaaaaaaaaaaaaa" AS (SELECT 1) SELECT * FROM "issues_analyzed"',
    ],
    ['IN with a quoted table', 'SELECT * FROM activityTypes WHERE 1 IN "members_sorted"'],
    ['in() with a quoted table', 'SELECT * FROM activityTypes WHERE in(1, "members_sorted")'],
    ['a quoted alias', 'SELECT count() AS "Total" FROM activityTypes'],
    ['a spaced quoted function call', `SELECT "dictGet" ('d', 'x', 1) FROM activityTypes`],
    ['a quoted name in parentheses after FROM', 'SELECT * FROM ("issues_analyzed")'],
    ['a doubly parenthesized table', 'SELECT * FROM ((issues_analyzed))'],
    [
      'a parenthesized aliased JOIN target',
      'SELECT * FROM activityTypes a JOIN (issues_analyzed AS t) ON 1',
    ],
    [
      'a UNION before a parenthesis',
      'SELECT 1 FROM activityTypes) UNION (SELECT 1 FROM activityTypes',
    ],
    ['unbalanced parentheses', 'SELECT (1 FROM activityTypes'],
    ['an unterminated string', "SELECT 'x FROM members_sorted"],
    [
      'a column expression in an IN list',
      'SELECT * FROM activityTypes WHERE 1 IN (1 + members_sorted)',
    ],
    [
      'a bare interval unit in an IN list',
      'SELECT count() FROM issues_analyzed WHERE id IN (year)',
    ],
    ['a bare INTERVAL in an IN list', 'SELECT count() FROM issues_analyzed WHERE id IN (interval)'],
    ['dictIsIn', "SELECT dictIsIn('hierarchy', 6, 3) FROM activityTypes"],
    [
      'a comma join after an alias starting with using',
      'SELECT m.* FROM activityTypes usingx, members_sorted m LIMIT 1',
    ],
    [
      'a keyword alias hiding a comma join',
      'SELECT m.* FROM activityTypes AS where, issues_analyzed AS m LIMIT 1',
    ],
    [
      'a keyword-named column before IN',
      'SELECT tuple(*) AS on FROM issues_analyzed WHERE on IN (issues_analyzed) LIMIT 1',
    ],
    [
      'a table as the last item of an IN list',
      'SELECT count() FROM issues_analyzed WHERE id IN (1, members_sorted)',
    ],
    [
      'a comma join after a parenthesized USING list',
      'SELECT m.* FROM activityTypes a JOIN activityTypes b USING (activityType), members_sorted m LIMIT 1',
    ],
    [
      'NOT IN with a parenthesized table',
      'SELECT count() FROM issues_analyzed WHERE id NOT IN (members_sorted)',
    ],
    [
      'GLOBAL NOT IN with a parenthesized table',
      'SELECT count() FROM issues_analyzed WHERE id GLOBAL NOT IN (issues_analyzed)',
    ],
    [
      'IN with a unary plus table',
      'SELECT tuple(*) IN +issues_analyzed FROM issues_analyzed LIMIT 1',
    ],
    ['IN with a unary plus outside table', 'SELECT 1 IN +members_sorted FROM activityTypes'],
    [
      'a table as the set of the in() function form',
      'SELECT count() FROM issues_analyzed WHERE in(state, members_sorted)',
    ],
    [
      'a zero-width space after IN',
      'SELECT count() FROM activityTypes WHERE (id, title) IN\u200bpull_requests_analyzed',
    ],
    ['a zero-width space before a call', "SELECT dictGet\u200b('d', 'x', 1) FROM activityTypes"],
    ['a bare SELECT inside position()', 'SELECT position(SELECT count() FROM members_sorted)'],
    [
      'a fake CTE inside an array literal',
      'WITH [1, members_sorted AS (SELECT 1)] AS arr SELECT * FROM members_sorted',
    ],
    [
      'inIgnoreSet with a table',
      'SELECT count() FROM issues_analyzed WHERE inIgnoreSet(id, members_sorted)',
    ],
    [
      'globalNotNullInIgnoreSet with a table',
      'SELECT 1 FROM activityTypes WHERE globalNotNullInIgnoreSet(1, members_sorted)',
    ],
    [
      'a triply parenthesized table after IN',
      'SELECT * FROM activityTypes WHERE id IN (((issues_analyzed)))',
    ],
    [
      'a dotted name after IN that starts with a CTE name',
      'WITH db AS (SELECT 1 AS x) SELECT count() FROM issues_analyzed WHERE id IN db.members_sorted',
    ],
    [
      'a doubly parenthesized table after IN',
      'SELECT * FROM issues_analyzed WHERE id IN ((members_sorted))',
    ],
    [
      'a parenthesized table inside in()',
      'SELECT * FROM activityTypes WHERE in(1, (members_sorted))',
    ],
    [
      'an unknown function inside an IN list',
      'SELECT * FROM activityTypes WHERE 1 IN (someTable(1))',
    ],
    ['a table function after IN', "SELECT 1 FROM activityTypes WHERE 1 IN remote('host', db, tbl)"],
    [
      'a table function inside in()',
      "SELECT 1 FROM activityTypes WHERE in(1, url('https://example.com', CSV))",
    ],
    [
      'a table function in a scalar position',
      "SELECT (SELECT count() FROM activityTypes) + length(s3('x'))",
    ],
    ['a backtick identifier', 'SELECT * FROM `members_sorted`'],
    ['a hash comment', 'SELECT 1 FROM activityTypes # x'],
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
