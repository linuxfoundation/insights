// Copyright (c) 2025 The Linux Foundation and each contributor.
// SPDX-License-Identifier: MIT

// Tables that carry project rows; every read is narrowed to the requesting segment.
const SEGMENT_SCOPED_TABLES = [
  'activityRelations_data_copilot',
  'pull_requests_analyzed',
  'issues_analyzed',
];

// Catalog tables with no per-project rows.
const SHARED_TABLES = ['activityTypes'];

export const COPILOT_SQL_TABLES = [...SEGMENT_SCOPED_TABLES, ...SHARED_TABLES];

export const COPILOT_SQL_ROW_LIMIT = 1000;
export const COPILOT_SQL_MAX_EXECUTION_SECONDS = 30;

const FORBIDDEN_KEYWORDS =
  /\b(INSERT|ALTER|CREATE|DROP|TRUNCATE|DELETE|UPDATE|RENAME|ATTACH|DETACH|OPTIMIZE|SYSTEM|GRANT|REVOKE|KILL|SETTINGS|FORMAT|INTO|OUTFILE)\b/i;
const FORBIDDEN_FUNCTIONS = /\b(dictGet\w*|dictHas|joinGet\w*)\s*\(/i;
// FROM inside these functions is part of the call syntax, not a table reference.
const FROM_SYNTAX_FUNCTIONS = new Set(['EXTRACT', 'TRIM', 'SUBSTRING', 'POSITION', 'OVERLAY']);
const FROM_CLAUSE_END =
  /^(WHERE|PREWHERE|GROUP|ORDER|LIMIT|HAVING|WINDOW|QUALIFY|UNION|INTERSECT|EXCEPT)\b/i;
const SEGMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class CopilotSqlRejectedError extends Error {}

const reject = (reason: string): never => {
  throw new CopilotSqlRejectedError(`Query rejected: ${reason}`);
};

// Blank out string literal contents so keywords inside strings are ignored, keeping offsets.
const maskStrings = (sql: string): string =>
  sql.replace(/'(?:[^'\\]|\\.|'')*'/g, (literal) => `'${' '.repeat(literal.length - 2)}'`);

const depthAt = (sql: string, index: number): number => {
  let depth = 0;
  for (let i = 0; i < index; i++) {
    if (sql[i] === '(') depth++;
    else if (sql[i] === ')') depth--;
  }
  return depth;
};

const enclosingFunctionName = (sql: string, index: number): string | null => {
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    if (sql[i] === ')') depth++;
    else if (sql[i] === '(') {
      if (depth === 0) {
        const match = sql.slice(0, i).match(/([A-Za-z_]\w*)\s*$/);
        return match ? match[1]!.toUpperCase() : null;
      }
      depth--;
    }
  }
  return null;
};

const closingParenIndex = (sql: string, openIndex: number): number => {
  let depth = 0;
  for (let i = openIndex; i < sql.length; i++) {
    if (sql[i] === '(') depth++;
    else if (sql[i] === ')' && --depth === 0) return i;
  }
  return sql.length;
};

const hasCommaJoin = (sql: string, fromEnd: number): boolean => {
  const startDepth = depthAt(sql, fromEnd);
  let depth = startDepth;
  for (let i = fromEnd; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth < startDepth) return false;
    } else if (depth === startDepth) {
      if (ch === ',') return true;
      if (/\s/.test(sql[i - 1] ?? ' ') && FROM_CLAUSE_END.test(sql.slice(i))) return false;
    }
  }
  return false;
};

/**
 * Validates model-written SQL and rewrites it so it can only read allow-listed tables,
 * only the requesting project's rows, and a bounded number of rows.
 */
export function buildScopedCopilotSql(sql: string, segmentId: string): string {
  if (!SEGMENT_ID_PATTERN.test(segmentId || '')) {
    reject('no project segment to scope the query to');
  }

  const query = sql.trim().replace(/;\s*$/, '');
  const masked = maskStrings(query);

  if (!/^(SELECT|WITH)\b/i.test(masked)) reject('only SELECT queries are allowed');
  if (/[;`"]|--|\/\*|#/.test(masked)) {
    reject('multiple statements, comments and quoted identifiers are not allowed');
  }
  const keyword = masked.match(FORBIDDEN_KEYWORDS);
  if (keyword) reject(`${keyword[1]!.toUpperCase()} is not allowed`);
  const fn = masked.match(FORBIDDEN_FUNCTIONS);
  if (fn) reject(`${fn[1]} is not allowed`);

  // A CTE name only refers to the CTE after its definition closes; inside it, the name is the table.
  const cteDefinitionEnds = new Map<string, number>();
  for (const m of masked.matchAll(/(?:\bWITH|,)\s*([A-Za-z_]\w*)\s+AS\s*\(/gi)) {
    if (!cteDefinitionEnds.has(m[1]!)) {
      cteDefinitionEnds.set(m[1]!, closingParenIndex(masked, m.index! + m[0].length - 1));
    }
  }
  const isCteReference = (name: string, index: number) =>
    index > (cteDefinitionEnds.get(name) ?? Infinity);

  for (const m of masked.matchAll(/\bIN\s+([A-Za-z_]\w*)\b(?!\s*\()/gi)) {
    if (!isCteReference(m[1]!, m.index!)) reject(`IN ${m[1]} is not allowed`);
  }

  const isFunctionSyntaxFrom = (index: number) =>
    FROM_SYNTAX_FUNCTIONS.has(enclosingFunctionName(masked, index) ?? '');

  for (const m of masked.matchAll(/\bFROM\b/gi)) {
    if (!isFunctionSyntaxFrom(m.index!) && hasCommaJoin(masked, m.index! + m[0].length)) {
      reject('comma joins are not allowed, use JOIN');
    }
  }

  const allowed = COPILOT_SQL_TABLES.join(', ');
  const replacements: Array<{ start: number; end: number; text: string }> = [];

  for (const m of masked.matchAll(/\b(FROM|JOIN)\s+([A-Za-z_][\w.]*)(\s*\()?/gi)) {
    const [whole, clause, name, call] = m;
    const start = m.index! + whole.length - name!.length - (call?.length ?? 0);
    const end = start + name!.length;

    if (clause!.toUpperCase() === 'FROM' && isFunctionSyntaxFrom(m.index!)) continue;
    if (/\bARRAY\s*$/i.test(masked.slice(0, m.index!))) continue;
    if (call) reject(`table function ${name} is not allowed`);
    if (isCteReference(name!, start)) continue;

    if (SEGMENT_SCOPED_TABLES.includes(name!)) {
      const alias =
        /^\s+(?!(?:WHERE|PREWHERE|GROUP|ORDER|LIMIT|HAVING|WINDOW|QUALIFY|FINAL|SAMPLE|ARRAY|LEFT|RIGHT|INNER|OUTER|FULL|CROSS|GLOBAL|ANY|ALL|SEMI|ANTI|ASOF|PASTE|JOIN|ON|USING|UNION|INTERSECT|EXCEPT)\b)(AS\b|[A-Za-z_])/i.test(
          masked.slice(end),
        );
      replacements.push({
        start,
        end,
        text: `(SELECT * FROM ${name} WHERE segmentId = '${segmentId}')${alias ? '' : ` AS ${name}`}`,
      });
    } else if (!COPILOT_SQL_TABLES.includes(name!)) {
      reject(`${name} is not an allowed table (allowed: ${allowed})`);
    }
  }

  let scoped = query;
  for (const r of replacements.sort((a, b) => b.start - a.start)) {
    scoped = scoped.slice(0, r.start) + r.text + scoped.slice(r.end);
  }

  return `SELECT * FROM (${scoped}) LIMIT ${COPILOT_SQL_ROW_LIMIT} SETTINGS max_execution_time = ${COPILOT_SQL_MAX_EXECUTION_SECONDS}`;
}
