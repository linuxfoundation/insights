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
  /\b(INSERT|ALTER|CREATE|DROP|TRUNCATE|DELETE|UPDATE|RENAME|ATTACH|DETACH|OPTIMIZE|SYSTEM|GRANT|REVOKE|KILL|SETTINGS|INTO|OUTFILE|UNION|INTERSECT)\b|\b(FORMAT)\b(?!\s*\()/i;
// Dictionary lookups and table functions read data outside the allowed tables wherever they appear.
const FORBIDDEN_FUNCTIONS =
  /\b(dict\w*|joinGet\w*|file|remote|remoteSecure|url|urlCluster|s3|s3Cluster|gcs|hdfs|hdfsCluster|azureBlobStorage\w*|cluster|clusterAllReplicas|merge|mergeTreeIndex|mysql|postgresql|mongodb|redis|sqlite|jdbc|odbc|input|view|viewIfPermitted|executable|dictionary|iceberg\w*|deltaLake\w*|hudi\w*|loop|(?:global)?(?:not)?(?:null)?inIgnoreSet)\s*\(/i;
// Scalar helpers the model uses inside IN lists, e.g. IN (toYear(today()), toYear(today()) - 1).
const IN_LIST_FUNCTIONS =
  /^(to[A-Z]\w*|today|yesterday|now|now64|lower|upper|concat|trim\w*|substring\w*|replace\w*|date\w*|add[A-Z]\w*|subtract[A-Z]\w*|if|coalesce|round|floor|ceil|abs|length)$/;
const IN_LIST_KEYWORDS = /^(NULL|TRUE|FALSE)$/i;
// INTERVAL and its unit count as keywords only in the full INTERVAL <n> <unit> form.
const INTERVAL_UNIT = /^(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|QUARTER|YEAR)$/i;
const INTERVAL_TAIL = /^\s+[\d.]+\s+(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|QUARTER|YEAR)\b/i;
// Operator and function forms of IN, which can take a table name as an argument.
const IN_CALL = /\b(?:global)?(?:not)?(?:null)?in\s*\(/gi;
// FROM inside these functions is part of the call syntax, not a table reference.
const FROM_SYNTAX_FUNCTIONS = new Set(['EXTRACT', 'TRIM', 'SUBSTRING', 'POSITION', 'OVERLAY']);
const FROM_CLAUSE_END =
  /^(WHERE|PREWHERE|GROUP|ORDER|LIMIT|HAVING|WINDOW|QUALIFY|UNION|INTERSECT|EXCEPT)\b/i;
const JOIN_START =
  /^(JOIN|LEFT|RIGHT|INNER|OUTER|FULL|CROSS|GLOBAL|ANY|ALL|SEMI|ANTI|ASOF|PASTE)\b/i;
// Keywords that can't be used as aliases, so they always read as syntax to the checks below.
const RESERVED_ALIAS =
  /\bAS\s+(WHERE|PREWHERE|GROUP|ORDER|LIMIT|HAVING|WINDOW|QUALIFY|UNION|INTERSECT|EXCEPT|SETTINGS|FORMAT|ON|USING|JOIN|LEFT|RIGHT|INNER|OUTER|FULL|CROSS|GLOBAL|ANY|ALL|SEMI|ANTI|ASOF|PASTE|ARRAY|FROM|SELECT|WITH|IN|NOT|AND|OR|WHEN|THEN|ELSE|BY|FINAL|SAMPLE|OFFSET|FETCH|INTERVAL)\b/i;
const SEGMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class CopilotSqlRejectedError extends Error {}

const reject = (reason: string): never => {
  throw new CopilotSqlRejectedError(`Query rejected: ${reason}`);
};

const STRING_LITERAL = /'(?:[^'\\]|\\[\s\S]|'')*'/y;

// Drops -- and /* */ comments outside string literals.
const stripComments = (sql: string): string => {
  let out = '';
  for (let i = 0; i < sql.length;) {
    STRING_LITERAL.lastIndex = i;
    const literal = sql[i] === "'" ? STRING_LITERAL.exec(sql) : null;
    if (sql[i] === "'" && !literal) reject('unterminated string literal');
    if (literal) {
      out += literal[0];
      i += literal[0].length;
    } else if (sql.startsWith('--', i)) {
      const eol = sql.indexOf('\n', i);
      i = eol === -1 ? sql.length : eol;
    } else if (sql.startsWith('/*', i)) {
      const close = sql.indexOf('*/', i + 2);
      i = close === -1 ? sql.length : close + 2;
      out += ' ';
    } else {
      out += sql[i++];
    }
  }
  return out;
};

// Blank out string literal contents so their text is ignored, keeping offsets.
const maskStrings = (sql: string): string => {
  let out = '';
  for (let i = 0; i < sql.length;) {
    STRING_LITERAL.lastIndex = i;
    const literal = sql[i] === "'" ? STRING_LITERAL.exec(sql) : null;
    if (sql[i] === "'" && !literal) reject('unterminated string literal');
    if (literal) {
      out += `'${' '.repeat(literal[0].length - 2)}'`;
      i += literal[0].length;
    } else {
      out += sql[i++];
    }
  }
  return out;
};

const parenthesesBalance = (sql: string): boolean => {
  let depth = 0;
  for (const ch of sql) {
    if (ch === '(') depth++;
    else if (ch === ')' && --depth < 0) return false;
  }
  return depth === 0;
};

const depthAt = (sql: string, index: number): number => {
  let depth = 0;
  for (let i = 0; i < index; i++) {
    if (sql[i] === '(') depth++;
    else if (sql[i] === ')') depth--;
  }
  return depth;
};

const enclosingParenIndex = (sql: string, index: number): number | null => {
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    if (sql[i] === ')') depth++;
    else if (sql[i] === '(' && depth-- === 0) return i;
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

const splitTopLevel = (sql: string): string[] => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < sql.length; i++) {
    if (sql[i] === '(') depth++;
    else if (sql[i] === ')') depth--;
    else if (sql[i] === ',' && depth === 0) {
      parts.push(sql.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(sql.slice(start));
  return parts;
};

const hasCommaJoin = (sql: string, fromEnd: number): boolean => {
  const startDepth = depthAt(sql, fromEnd);
  let depth = startDepth;
  let inUsing = false;
  for (let i = fromEnd; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth < startDepth) return false;
    } else if (depth === startDepth) {
      const atWord = /\s/.test(sql[i - 1] ?? ' ');
      if (ch === ',' && !inUsing) return true;
      if (atWord && FROM_CLAUSE_END.test(sql.slice(i))) return false;
      // An unparenthesized USING a, b column list runs until the next join.
      if (atWord && /^USING\b(?!\s*\()/i.test(sql.slice(i))) inUsing = true;
      else if (atWord && JOIN_START.test(sql.slice(i))) inUsing = false;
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

  const query = stripComments(sql).trim().replace(/;\s*$/, '');
  const masked = maskStrings(query);

  if (!/^(SELECT|WITH)\b/i.test(masked)) reject('only SELECT queries are allowed');
  if (/[;`"$#]/.test(masked)) {
    reject('multiple statements, quoted identifiers, $ and # are not allowed; use plain aliases');
  }
  if (!parenthesesBalance(masked)) reject('unbalanced parentheses');
  // ClickHouse skips some Unicode spaces that \s doesn't match, so allow only ASCII outside strings.
  if (/[^\x20-\x7E\t\r\n]/.test(masked))
    reject('non-ASCII characters outside strings are not allowed');
  const keyword = masked.match(FORBIDDEN_KEYWORDS);
  if (keyword) reject(`${(keyword[1] ?? keyword[2])!.toUpperCase()} is not allowed`);
  if (/\bEXCEPT\s*\(?\s*SELECT\b/i.test(masked)) reject('EXCEPT is not allowed');
  const fn = masked.match(FORBIDDEN_FUNCTIONS);
  if (fn) reject(`${fn[1]} is not allowed`);
  if (/\(\s*WITH\b/i.test(masked)) reject('WITH is only allowed at the start of the query');
  if (/\bARRAY\s+JOIN\b/i.test(masked)) reject('ARRAY JOIN is not allowed, use arrayJoin()');
  if (/\b(?:FROM|JOIN)\s*\(\s*[A-Za-z_][\w.]*\s*\)/i.test(masked)) {
    reject('parenthesized table names are not allowed');
  }

  // CTE names come only from the leading WITH clause and are visible after their definition.
  const cteDefinitionEnds = new Map<string, number>();
  if (/^WITH\b/i.test(masked)) {
    let pos = 4;
    for (;;) {
      const cte = /^\s*([A-Za-z_]\w*)\s+AS\s*\(/i.exec(masked.slice(pos));
      let segmentEnd: number;
      if (cte) {
        const close = closingParenIndex(masked, pos + cte[0].length - 1);
        if (!cteDefinitionEnds.has(cte[1]!)) cteDefinitionEnds.set(cte[1]!, close);
        segmentEnd = close + 1;
      } else {
        segmentEnd = pos;
      }
      // Skip to the next depth-0 comma, or stop at the main SELECT.
      let depth = 0;
      let i = segmentEnd;
      for (; i < masked.length; i++) {
        const ch = masked[i];
        if (ch === '(' || ch === '[') depth++;
        else if (ch === ')' || ch === ']') depth--;
        else if (depth === 0 && (ch === ',' || /^\bSELECT\b/i.test(masked.slice(i)))) break;
      }
      if (masked[i] !== ',') break;
      pos = i + 1;
    }
  }
  const isCteReference = (name: string, index: number) =>
    index > (cteDefinitionEnds.get(name) ?? Infinity);

  const reservedAlias = masked.match(RESERVED_ALIAS);
  if (reservedAlias) reject(`${reservedAlias[1]} can't be used as an alias`);
  if (/\bIN\s*(?=[^\s(A-Za-z_])/i.test(masked)) {
    reject('IN must be followed by a list, a subquery or a CTE name');
  }
  for (const m of masked.matchAll(/\bIN\s+([A-Za-z_][\w.]*)(?![\w.]|\s*\()/gi)) {
    if (!isCteReference(m[1]!, m.index!)) reject(`IN ${m[1]} is not allowed`);
  }
  if (/\bIN\s+[A-Za-z_][\w.]*\s*\(/i.test(masked)) {
    reject('IN with a function call is not allowed, list values or use a subquery');
  }
  for (const m of masked.matchAll(IN_CALL)) {
    const open = m.index! + m[0].length - 1;
    const args = masked.slice(open + 1, closingParenIndex(masked, open));
    if (/^\s*(SELECT|WITH)\b/i.test(args)) continue;
    // A lone operand may be read as a table; in a list, earlier items are values (in(value, set)
    // or a tuple), so they may be plain column names, while the last item is always checked.
    const items = splitTopLevel(args);
    for (const [index, arg] of items.entries()) {
      let name = arg.trim();
      if (index < items.length - 1 && /^[A-Za-z_][\w.]*$/.test(name)) continue;
      while (name.startsWith('(') && closingParenIndex(name, 0) === name.length - 1) {
        name = name.slice(1, -1).trim();
      }
      if (/^(SELECT|WITH)\b/i.test(name)) continue;
      // Anything else must be built from literals and allowed scalar helpers only.
      for (const token of name.matchAll(/\b[A-Za-z_][\w.]*/g)) {
        const isCall = /^\s*\(/.test(name.slice(token.index! + token[0].length));
        const rest = name.slice(token.index! + token[0].length);
        const afterInterval =
          (/^INTERVAL$/i.test(token[0]) && INTERVAL_TAIL.test(rest)) ||
          (INTERVAL_UNIT.test(token[0]) &&
            /\bINTERVAL\s+[\d.]+\s+$/i.test(name.slice(0, token.index!)));
        const ok = isCall
          ? IN_LIST_FUNCTIONS.test(token[0])
          : IN_LIST_KEYWORDS.test(token[0]) || afterInterval;
        if (!ok) reject(`IN with ${token[0]} is not allowed, list values or use a subquery`);
      }
    }
  }

  const isFunctionSyntaxFrom = (index: number) => {
    // ORDER BY ... WITH FILL FROM <expr> is a range bound, not a table.
    if (/\bWITH\s+FILL\s+$/i.test(masked.slice(0, index))) return true;
    const open = enclosingParenIndex(masked, index);
    const name = open === null ? null : /([A-Za-z_]\w*)\s*$/.exec(masked.slice(0, open))?.[1];
    return (
      !!name &&
      FROM_SYNTAX_FUNCTIONS.has(name.toUpperCase()) &&
      !/\b(SELECT|WITH)\b/i.test(masked.slice(open! + 1, index))
    );
  };

  for (const m of masked.matchAll(/\b(FROM|JOIN)\b/gi)) {
    const end = m.index! + m[0].length;
    if (m[1]!.toUpperCase() === 'FROM' && isFunctionSyntaxFrom(m.index!)) continue;
    if (!/^(\s+[A-Za-z_]|\s*\(\s*(SELECT|WITH)\b)/i.test(masked.slice(end))) {
      reject(`${m[1]!.toUpperCase()} must be followed by a table name or a subquery`);
    }
    if (m[1]!.toUpperCase() === 'FROM' && hasCommaJoin(masked, end)) {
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
        text: `(SELECT * FROM ${name} AS __scope WHERE __scope.segmentId = '${segmentId}')${alias ? '' : ` AS ${name}`}`,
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
