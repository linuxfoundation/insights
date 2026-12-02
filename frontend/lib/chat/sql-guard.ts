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

const SEGMENT_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Words that are never read as a name, so they can't pose as a table, alias, CTE or column.
const RESERVED = new Set(
  (
    'SELECT FROM WHERE PREWHERE GROUP ORDER BY LIMIT OFFSET FETCH HAVING WINDOW QUALIFY WITH AS ON ' +
    'USING JOIN INNER LEFT RIGHT FULL OUTER CROSS SEMI ANTI ASOF PASTE GLOBAL ANY ALL ARRAY FINAL ' +
    'SAMPLE UNION INTERSECT EXCEPT DISTINCT AND OR NOT IN IS NULL TRUE FALSE LIKE ILIKE BETWEEN ' +
    'CASE WHEN THEN ELSE END INTERVAL EXISTS CAST EXTRACT OVER PARTITION ROWS RANGE ROW CURRENT ' +
    'UNBOUNDED PRECEDING FOLLOWING ASC DESC ASCENDING DESCENDING NULLS FIRST LAST FILL STEP TO ' +
    'TOTALS ROLLUP CUBE TIES COLLATE SETTINGS FORMAT INTO RECURSIVE REPLACE APPLY'
  ).split(' '),
);
// Reserved words that are also ordinary function names, e.g. left(s, 3) or any(x).
const RESERVED_FUNCTIONS = new Set([
  'LEFT',
  'RIGHT',
  'ANY',
  'ARRAY',
  'REPLACE',
  'RANGE',
  'FORMAT',
  'LIKE',
  'ILIKE',
]);

// Functions that read data outside the query's own tables, or take a table as an argument.
const FORBIDDEN_FUNCTIONS =
  /^(dict\w*|joinGet\w*|hasColumnInTable|catboostEvaluate|file|remote|remoteSecure|url|urlCluster|s3|s3Cluster|gcs|hdfs|hdfsCluster|azureBlobStorage\w*|cluster|clusterAllReplicas|merge|mergeTreeIndex|mysql|postgresql|mongodb|redis|sqlite|jdbc|odbc|input|view|viewIfPermitted|executable|dictionary|iceberg\w*|deltaLake\w*|hudi\w*|loop|(?:global)?(?:not)?(?:null)?in(?:IgnoreSet)?)$/i;
// Scalar helpers allowed inside IN lists, e.g. IN (toYear(today()), toYear(today()) - 1).
const IN_LIST_FUNCTIONS =
  /^(to[A-Z]\w*|today|yesterday|now|now64|lower|upper|concat|trim\w*|substring\w*|replace\w*|date\w*|add[A-Z]\w*|subtract[A-Z]\w*|if|coalesce|round|floor|ceil|abs|length)$/;
const INTERVAL_UNITS = /^(SECOND|MINUTE|HOUR|DAY|WEEK|MONTH|QUARTER|YEAR)$/i;
const MAX_DEPTH = 64;

export class CopilotSqlRejectedError extends Error {}

const reject = (reason: string): never => {
  throw new CopilotSqlRejectedError(`Query rejected: ${reason}`);
};

type Token =
  | { kind: 'word'; text: string; upper: string }
  | { kind: 'number' | 'string' | 'op' | 'end'; text: string; upper?: undefined };

const STRING_LITERAL = /'(?:[^'\\]|\\[\s\S]|'')*'/y;
const NUMBER = /(?:0x[0-9a-f]+|0b[01]+|\d+(?:\.\d*)?(?:e[+-]?\d+)?)(?![\w])/iy;
const WORD = /[A-Za-z_][A-Za-z0-9_]*/y;
const OPERATORS = ['->', '::', '<=', '>=', '!=', '<>', '==', '||', ...'()[],.+-*/%=<>?:'];

const tokenize = (sql: string): Token[] => {
  const tokens: Token[] = [];
  let i = 0;
  const match = (re: RegExp) => {
    re.lastIndex = i;
    return re.exec(sql)?.[0];
  };
  while (i < sql.length) {
    const ch = sql[i]!;
    if (/[ \t\r\n]/.test(ch)) {
      i++;
    } else if (sql.startsWith('--', i)) {
      const eol = sql.indexOf('\n', i);
      i = eol === -1 ? sql.length : eol;
    } else if (sql.startsWith('/*', i)) {
      const close = sql.indexOf('*/', i + 2);
      if (close === -1) reject('unterminated comment');
      i = close + 2;
    } else if (ch === ';' && /^;[\s;]*$/.test(sql.slice(i))) {
      break;
    } else if (ch === "'") {
      const text = match(STRING_LITERAL) ?? reject('unterminated string literal');
      tokens.push({ kind: 'string', text });
      i += text.length;
    } else if (/\d/.test(ch)) {
      const text = match(NUMBER) ?? reject(`invalid number near "${sql.slice(i, i + 12)}"`);
      tokens.push({ kind: 'number', text });
      i += text.length;
    } else if (/[A-Za-z_]/.test(ch)) {
      const text = match(WORD)!;
      tokens.push({ kind: 'word', text, upper: text.toUpperCase() });
      i += text.length;
    } else {
      const op = OPERATORS.find((o) => sql.startsWith(o, i));
      if (!op) {
        reject(
          /[;`"$#]/.test(ch)
            ? 'multiple statements, quoted identifiers, $ and # are not allowed; use plain aliases'
            : `character ${JSON.stringify(ch)} is not allowed outside strings`,
        );
      }
      tokens.push({ kind: 'op', text: op! });
      i += op!.length;
    }
  }
  tokens.push({ kind: 'end', text: '' });
  return tokens;
};

interface Expr {
  sql: string;
  // Built only from literals, subqueries and IN-list helpers, so it can't name a table.
  inSafe: boolean;
}

/**
 * Parses the subset of ClickHouse SELECT the copilot needs and prints it back from the parse.
 * Only the printed query is sent, so tables are exactly the FROM/JOIN/IN references seen here.
 */
class ScopedQueryBuilder {
  private pos = 0;
  private depth = 0;
  private readonly ctes = new Map<string, string>();

  constructor(
    private readonly tokens: Token[],
    private readonly segmentId: string,
  ) {}

  build(): string {
    if (!this.isWord('SELECT') && !this.isWord('WITH')) reject('only SELECT queries are allowed');
    const sql = this.query(true);
    const t = this.peek();
    if (t.kind !== 'end') {
      if (['UNION', 'INTERSECT', 'EXCEPT', 'SETTINGS', 'FORMAT', 'INTO'].includes(t.upper ?? '')) {
        reject(`${t.upper} is not allowed`);
      }
      this.unexpected();
    }
    return sql;
  }

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)]!;
  }

  private next(): Token {
    const t = this.peek();
    if (t.kind !== 'end') this.pos++;
    return t;
  }

  private isWord(word: string, offset = 0) {
    return this.peek(offset).upper === word;
  }

  private isOp(op: string, offset = 0) {
    const t = this.peek(offset);
    return t.kind === 'op' && t.text === op;
  }

  private isName(offset = 0) {
    const t = this.peek(offset);
    return t.kind === 'word' && !RESERVED.has(t.upper);
  }

  private acceptWord(word: string) {
    if (!this.isWord(word)) return false;
    this.pos++;
    return true;
  }

  private acceptOp(op: string) {
    if (!this.isOp(op)) return false;
    this.pos++;
    return true;
  }

  private expectWord(word: string) {
    if (!this.acceptWord(word)) this.unexpected(word);
  }

  private expectOp(op: string) {
    if (!this.acceptOp(op)) this.unexpected(op);
  }

  private unexpected(expected?: string): never {
    const t = this.peek();
    const found = t.kind === 'end' ? 'end of query' : `"${t.text}"`;
    return reject(`unexpected ${found}${expected ? `, expected ${expected}` : ''}`);
  }

  private name(what: string): string {
    const t = this.peek();
    if (t.kind !== 'word') this.unexpected(what);
    if (RESERVED.has(t.upper!)) reject(`${t.text} is a SQL keyword and can't be used as ${what}`);
    if (t.text.startsWith('__')) reject(`${what} must not start with __`);
    this.pos++;
    return t.text;
  }

  private nested<T>(fn: () => T): T {
    if (++this.depth > MAX_DEPTH) reject('query is nested too deeply');
    try {
      return fn();
    } finally {
      this.depth--;
    }
  }

  private list<T>(item: () => T): T[] {
    const items = [item()];
    while (this.acceptOp(',')) items.push(item());
    return items;
  }

  private query(top: boolean): string {
    return this.nested(() => {
      let withClause = '';
      if (this.acceptWord('WITH')) {
        if (!top) reject('WITH is only allowed at the start of the query');
        if (this.isWord('RECURSIVE')) reject('WITH RECURSIVE is not allowed');
        withClause = `WITH ${this.list(() => this.withItem()).join(', ')} `;
      }
      return withClause + this.select();
    });
  }

  private withItem(): string {
    const isCte =
      this.peek().kind === 'word' &&
      this.isWord('AS', 1) &&
      this.isOp('(', 2) &&
      (this.isWord('SELECT', 3) || this.isWord('WITH', 3));
    if (isCte) {
      const name = this.name('a CTE name');
      this.pos += 2;
      const body = this.query(false);
      this.expectOp(')');
      if (this.ctes.has(name)) reject(`CTE ${name} is defined twice`);
      // Renamed so a CTE can never be confused with a real table of the same name.
      const renamed = `__cte_${this.ctes.size}`;
      this.ctes.set(name, renamed);
      return `${renamed} AS (${body})`;
    }
    const value = this.expr().sql;
    this.expectWord('AS');
    const alias = this.name('an alias');
    if (COPILOT_SQL_TABLES.includes(alias) || this.ctes.has(alias)) {
      reject(`${alias} is a table or CTE name and can't be used as a WITH alias`);
    }
    return `${value} AS ${alias}`;
  }

  private select(): string {
    this.expectWord('SELECT');
    let sql = `SELECT ${this.acceptWord('DISTINCT') ? 'DISTINCT ' : ''}`;
    sql += this.list(() => this.selectItem()).join(', ');
    if (this.acceptWord('FROM')) sql += ` FROM ${this.fromClause()}`;
    if (this.acceptWord('PREWHERE')) sql += ` PREWHERE ${this.expr().sql}`;
    if (this.acceptWord('WHERE')) sql += ` WHERE ${this.expr().sql}`;
    if (this.acceptWord('GROUP')) {
      this.expectWord('BY');
      sql += ` GROUP BY ${this.acceptWord('ALL') ? 'ALL' : this.exprList()}`;
      if (this.acceptWord('WITH')) {
        const modifier = this.next().upper;
        if (!['TOTALS', 'ROLLUP', 'CUBE'].includes(modifier ?? '')) this.unexpected();
        sql += ` WITH ${modifier}`;
      }
    }
    if (this.acceptWord('HAVING')) sql += ` HAVING ${this.expr().sql}`;
    if (this.acceptWord('WINDOW')) {
      const windows = this.list(() => {
        const name = this.name('a window name');
        this.expectWord('AS');
        this.expectOp('(');
        const spec = this.windowSpec();
        this.expectOp(')');
        return `${name} AS (${spec})`;
      });
      sql += ` WINDOW ${windows.join(', ')}`;
    }
    if (this.acceptWord('QUALIFY')) sql += ` QUALIFY ${this.expr().sql}`;
    if (this.acceptWord('ORDER')) {
      this.expectWord('BY');
      sql += ` ORDER BY ${this.isWord('ALL') ? this.orderAll() : this.list(() => this.orderItem(true)).join(', ')}`;
    }
    if (this.acceptWord('LIMIT')) {
      sql += ` LIMIT ${this.limitValues()}`;
      if (this.acceptWord('BY')) {
        sql += ` BY ${this.exprList()}`;
        if (this.acceptWord('LIMIT')) sql += ` LIMIT ${this.limitValues()}`;
      }
    }
    return sql;
  }

  private selectItem(): string {
    if (this.acceptOp('*')) return '*';
    if (this.isName() && this.isOp('.', 1) && this.isOp('*', 2)) {
      const table = this.name('a table alias');
      this.pos += 2;
      return `${table}.*`;
    }
    const value = this.expr().sql;
    if (this.acceptWord('AS') || this.isName()) return `${value} AS ${this.name('an alias')}`;
    return value;
  }

  private fromClause(): string {
    let sql = this.tableRef();
    for (;;) {
      if (this.isOp(',')) reject('comma joins are not allowed, use JOIN');
      const join = this.joinKind();
      if (!join) return sql;
      sql += ` ${join} ${this.tableRef()}`;
      if (join === 'CROSS JOIN') continue;
      if (this.acceptWord('ON')) {
        sql += ` ON ${this.expr().sql}`;
      } else if (this.acceptWord('USING')) {
        const parenthesized = this.acceptOp('(');
        sql += ` USING (${this.list(() => this.name('a column')).join(', ')})`;
        if (parenthesized) this.expectOp(')');
      } else {
        this.unexpected('ON or USING');
      }
    }
  }

  private joinKind(): string | null {
    if (this.isWord('GLOBAL')) reject('GLOBAL JOIN is not allowed');
    if (this.acceptWord('CROSS')) {
      this.expectWord('JOIN');
      return 'CROSS JOIN';
    }
    const take = (words: string[]) => {
      const word = this.peek().upper;
      return word && words.includes(word) ? (this.pos++, word) : '';
    };
    const strictness = take(['ANY', 'ALL']);
    const side = take(['INNER', 'LEFT', 'RIGHT', 'FULL']);
    const strictnessAfter = strictness ? '' : take(['ANY', 'ALL']);
    const modifier = take(['OUTER', 'SEMI', 'ANTI']);
    const words = [strictness || strictnessAfter, side, modifier].filter(Boolean);
    if (!words.length && !this.isWord('JOIN')) return null;
    if (this.isWord('ASOF') || this.isWord('PASTE') || this.isWord('ARRAY')) {
      reject(`${this.peek().upper} JOIN is not allowed`);
    }
    this.expectWord('JOIN');
    return [...words, 'JOIN'].join(' ');
  }

  private tableRef(): string {
    let source: string;
    let defaultAlias: string | undefined;
    if (this.acceptOp('(')) {
      if (!this.isWord('SELECT') && !this.isWord('WITH')) {
        reject('parenthesized table names are not allowed');
      }
      source = `(${this.query(false)})`;
      this.expectOp(')');
    } else {
      const table = this.name('a table name');
      if (this.isOp('.')) reject('database-qualified table names are not allowed');
      if (this.isOp('(')) reject(`table function ${table} is not allowed`);
      source = this.tableSource(table);
      if (source !== table) defaultAlias = table;
    }
    if (this.isWord('FINAL') || this.isWord('SAMPLE'))
      reject(`${this.peek().upper} is not allowed`);
    if (this.acceptWord('AS') || this.isName()) return `${source} AS ${this.name('an alias')}`;
    return defaultAlias ? `${source} AS ${defaultAlias}` : source;
  }

  private tableSource(table: string): string {
    const cte = this.ctes.get(table);
    if (cte) return cte;
    if (SEGMENT_SCOPED_TABLES.includes(table)) {
      return `(SELECT * FROM ${table} AS __scope WHERE __scope.segmentId = '${this.segmentId}')`;
    }
    if (SHARED_TABLES.includes(table)) return table;
    return reject(`${table} is not an allowed table (allowed: ${COPILOT_SQL_TABLES.join(', ')})`);
  }

  private windowSpec(): string {
    const parts: string[] = [];
    if (this.acceptWord('PARTITION')) {
      this.expectWord('BY');
      parts.push(`PARTITION BY ${this.exprList()}`);
    }
    if (this.acceptWord('ORDER')) {
      this.expectWord('BY');
      parts.push(`ORDER BY ${this.list(() => this.orderItem(false)).join(', ')}`);
    }
    if (this.isWord('ROWS') || this.isWord('RANGE')) {
      const unit = this.next().upper;
      if (this.acceptWord('BETWEEN')) {
        const from = this.frameBound();
        this.expectWord('AND');
        parts.push(`${unit} BETWEEN ${from} AND ${this.frameBound()}`);
      } else {
        parts.push(`${unit} ${this.frameBound()}`);
      }
    }
    return parts.join(' ');
  }

  private frameBound(): string {
    if (this.acceptWord('CURRENT')) {
      this.expectWord('ROW');
      return 'CURRENT ROW';
    }
    const start = this.acceptWord('UNBOUNDED') ? 'UNBOUNDED' : this.numberLiteral();
    const direction = this.next().upper;
    if (direction !== 'PRECEDING' && direction !== 'FOLLOWING') {
      this.pos--;
      this.unexpected('PRECEDING or FOLLOWING');
    }
    return `${start} ${direction}`;
  }

  private orderItem(allowFill: boolean): string {
    let sql = this.expr().sql;
    const direction = this.peek().upper;
    if (direction === 'ASC' || direction === 'ASCENDING') sql += (this.pos++, ' ASC');
    else if (direction === 'DESC' || direction === 'DESCENDING') sql += (this.pos++, ' DESC');
    if (this.acceptWord('NULLS')) {
      const position = this.next().upper;
      if (position !== 'FIRST' && position !== 'LAST') this.unexpected('FIRST or LAST');
      sql += ` NULLS ${position}`;
    }
    if (allowFill && this.isWord('WITH') && this.isWord('FILL', 1)) {
      this.pos += 2;
      sql += ' WITH FILL';
      for (const bound of ['FROM', 'TO', 'STEP']) {
        if (this.acceptWord(bound)) sql += ` ${bound} ${this.expr().sql}`;
      }
    }
    return sql;
  }

  private orderAll(): string {
    this.pos++;
    const direction = this.peek().upper;
    if (direction === 'ASC' || direction === 'DESC') return (this.pos++, `ALL ${direction}`);
    return 'ALL';
  }

  private limitValues(): string {
    const first = this.numberLiteral();
    if (this.acceptOp(',')) return `${first}, ${this.numberLiteral()}`;
    if (this.acceptWord('OFFSET')) return `${first} OFFSET ${this.numberLiteral()}`;
    return first;
  }

  private numberLiteral(): string {
    const t = this.peek();
    if (t.kind !== 'number') this.unexpected('a number');
    this.pos++;
    return t.text;
  }

  private exprList(): string {
    return this.list(() => this.expr().sql).join(', ');
  }

  private expr(): Expr {
    return this.nested(() => this.ternary());
  }

  private binary(left: Expr, op: string, right: Expr): Expr {
    return { sql: `(${left.sql} ${op} ${right.sql})`, inSafe: left.inSafe && right.inSafe };
  }

  private ternary(): Expr {
    const condition = this.or();
    if (!this.acceptOp('?')) return condition;
    const then = this.nested(() => this.ternary());
    this.expectOp(':');
    const otherwise = this.nested(() => this.ternary());
    return {
      sql: `if(${condition.sql}, ${then.sql}, ${otherwise.sql})`,
      inSafe: condition.inSafe && then.inSafe && otherwise.inSafe,
    };
  }

  private or(): Expr {
    let left = this.and();
    while (this.acceptWord('OR')) left = this.binary(left, 'OR', this.and());
    return left;
  }

  private and(): Expr {
    let left = this.not();
    while (this.acceptWord('AND')) left = this.binary(left, 'AND', this.not());
    return left;
  }

  private not(): Expr {
    if (!this.acceptWord('NOT')) return this.comparison();
    const operand = this.nested(() => this.not());
    return { sql: `(NOT ${operand.sql})`, inSafe: operand.inSafe };
  }

  private comparison(): Expr {
    const left = this.concat();
    const t = this.peek();
    if (t.kind === 'op' && ['=', '==', '!=', '<>', '<', '>', '<=', '>='].includes(t.text)) {
      this.pos++;
      return this.binary(left, t.text, this.concat());
    }
    if (this.isWord('GLOBAL')) reject('GLOBAL IN is not allowed');
    const negated =
      this.isWord('NOT') && ['IN', 'LIKE', 'ILIKE', 'BETWEEN'].includes(this.peek(1).upper ?? '');
    if (negated) this.pos++;
    const not = negated ? 'NOT ' : '';
    if (this.acceptWord('IN'))
      return { sql: `(${left.sql} ${not}IN ${this.inSet()})`, inSafe: false };
    if (this.isWord('LIKE') || this.isWord('ILIKE')) {
      const op = this.next().upper;
      return this.binary(left, `${not}${op}`, this.concat());
    }
    if (this.acceptWord('BETWEEN')) {
      const low = this.concat();
      this.expectWord('AND');
      const high = this.concat();
      return {
        sql: `(${left.sql} ${not}BETWEEN ${low.sql} AND ${high.sql})`,
        inSafe: left.inSafe && low.inSafe && high.inSafe,
      };
    }
    if (negated) this.unexpected();
    if (this.acceptWord('IS')) {
      const isNot = this.acceptWord('NOT') ? 'NOT ' : '';
      this.expectWord('NULL');
      return { sql: `(${left.sql} IS ${isNot}NULL)`, inSafe: left.inSafe };
    }
    return left;
  }

  // The right side of IN: a subquery, a CTE name, or a list of constant values.
  private inSet(): string {
    if (this.isOp('(') && (this.isWord('SELECT', 1) || this.isWord('WITH', 1))) {
      this.pos++;
      const subquery = this.query(false);
      this.expectOp(')');
      return `(${subquery})`;
    }
    if (this.peek().kind === 'word' && !this.isOp('(', 1)) {
      const name = this.next().text;
      return (
        this.ctes.get(name) ?? reject(`IN ${name} is not allowed, list values or use a subquery`)
      );
    }
    if (!this.acceptOp('(')) this.unexpected('a value list or a subquery after IN');
    const values = this.list(() => this.expr());
    this.expectOp(')');
    if (values.some((v) => !v.inSafe)) {
      reject('IN lists may hold only literal values, simple date/string helpers and subqueries');
    }
    return `(${values.map((v) => v.sql).join(', ')})`;
  }

  private concat(): Expr {
    let left = this.additive();
    while (this.acceptOp('||')) left = this.binary(left, '||', this.additive());
    return left;
  }

  private additive(): Expr {
    let left = this.multiplicative();
    while (this.isOp('+') || this.isOp('-')) {
      const op = this.next().text;
      left = this.binary(left, op, this.multiplicative());
    }
    return left;
  }

  private multiplicative(): Expr {
    let left = this.unary();
    while (this.isOp('*') || this.isOp('/') || this.isOp('%')) {
      const op = this.next().text;
      left = this.binary(left, op, this.unary());
    }
    return left;
  }

  private unary(): Expr {
    if (!this.acceptOp('-')) return this.postfix();
    const operand = this.nested(() => this.unary());
    return { sql: `(-${operand.sql})`, inSafe: operand.inSafe };
  }

  private postfix(): Expr {
    let value = this.primary();
    for (;;) {
      if (this.acceptOp('[')) {
        const index = this.expr();
        this.expectOp(']');
        value = { sql: `${value.sql}[${index.sql}]`, inSafe: value.inSafe && index.inSafe };
      } else if (this.acceptOp('::')) {
        value = { sql: `CAST(${value.sql} AS ${this.type()})`, inSafe: value.inSafe };
      } else if (this.isOp('.') && /^\d+$/.test(this.peek(1).text)) {
        this.pos++;
        value = { sql: `tupleElement(${value.sql}, ${this.next().text})`, inSafe: value.inSafe };
      } else {
        return value;
      }
    }
  }

  private primary(): Expr {
    const t = this.peek();
    if (t.kind === 'number' || t.kind === 'string') {
      this.pos++;
      return { sql: t.text, inSafe: true };
    }
    if (this.acceptOp('(')) {
      if (this.isWord('SELECT') || this.isWord('WITH')) {
        const subquery = this.query(false);
        this.expectOp(')');
        return { sql: `(${subquery})`, inSafe: true };
      }
      const items = this.list(() => this.expr());
      this.expectOp(')');
      return {
        sql: items.length === 1 ? items[0]!.sql : `(${items.map((i) => i.sql).join(', ')})`,
        inSafe: items.every((i) => i.inSafe),
      };
    }
    if (this.acceptOp('[')) {
      const items = this.isOp(']') ? [] : this.list(() => this.expr());
      this.expectOp(']');
      return {
        sql: `[${items.map((i) => i.sql).join(', ')}]`,
        inSafe: items.every((i) => i.inSafe),
      };
    }
    if (t.kind !== 'word') return this.unexpected();

    switch (t.upper) {
      case 'NULL':
      case 'TRUE':
      case 'FALSE':
        this.pos++;
        return { sql: t.upper, inSafe: true };
      case 'CASE':
        return this.caseExpr();
      case 'INTERVAL': {
        this.pos++;
        const amount = this.nested(() => this.postfix());
        const unit = this.next().upper;
        if (!unit || !INTERVAL_UNITS.test(unit)) this.unexpected('an interval unit');
        const fn = `toInterval${unit![0]}${unit!.slice(1).toLowerCase()}`;
        return { sql: `${fn}(${amount.sql})`, inSafe: amount.inSafe };
      }
      case 'CAST': {
        this.pos++;
        this.expectOp('(');
        const value = this.expr();
        let sql: string;
        if (this.acceptWord('AS')) {
          sql = `CAST(${value.sql} AS ${this.type()})`;
        } else {
          this.expectOp(',');
          const type = this.next();
          if (type.kind !== 'string') this.unexpected('a type name');
          sql = `CAST(${value.sql}, ${type.text})`;
        }
        this.expectOp(')');
        return { sql, inSafe: value.inSafe };
      }
      case 'EXTRACT':
        if (this.isOp('(', 1) && this.isWord('FROM', 3)) {
          this.pos += 2;
          const unit = this.next().upper;
          if (!unit || !INTERVAL_UNITS.test(unit)) this.unexpected('a date part');
          this.expectWord('FROM');
          const value = this.expr();
          this.expectOp(')');
          return { sql: `EXTRACT(${unit} FROM ${value.sql})`, inSafe: value.inSafe };
        }
        return this.functionCall();
      case 'EXISTS': {
        this.pos++;
        this.expectOp('(');
        if (!this.isWord('SELECT')) this.unexpected('a subquery');
        const subquery = this.query(false);
        this.expectOp(')');
        return { sql: `EXISTS (${subquery})`, inSafe: false };
      }
    }

    if ((t.upper === 'DATE' || t.upper === 'TIMESTAMP') && this.peek(1).kind === 'string') {
      this.pos++;
      const fn = t.upper === 'DATE' ? 'toDate' : 'toDateTime';
      return { sql: `${fn}(${this.next().text})`, inSafe: true };
    }
    if (this.isOp('(', 1)) {
      if (RESERVED.has(t.upper) && !RESERVED_FUNCTIONS.has(t.upper)) this.unexpected();
      return this.functionCall();
    }
    const parts = [this.name('a column name')];
    while (this.isOp('.') && this.peek(1).kind === 'word') {
      this.pos++;
      parts.push(this.name('a column name'));
    }
    return { sql: parts.join('.'), inSafe: false };
  }

  private caseExpr(): Expr {
    this.pos++;
    const parts: Expr[] = [];
    let sql = 'CASE';
    if (!this.isWord('WHEN')) {
      const operand = this.expr();
      parts.push(operand);
      sql += ` ${operand.sql}`;
    }
    if (!this.isWord('WHEN')) this.unexpected('WHEN');
    while (this.acceptWord('WHEN')) {
      const when = this.expr();
      this.expectWord('THEN');
      const then = this.expr();
      parts.push(when, then);
      sql += ` WHEN ${when.sql} THEN ${then.sql}`;
    }
    if (this.acceptWord('ELSE')) {
      const otherwise = this.expr();
      parts.push(otherwise);
      sql += ` ELSE ${otherwise.sql}`;
    }
    this.expectWord('END');
    return { sql: `(${sql} END)`, inSafe: parts.every((p) => p.inSafe) };
  }

  private functionCall(): Expr {
    return this.nested(() => {
      const name = this.next().text;
      if (FORBIDDEN_FUNCTIONS.test(name) || name.startsWith('__')) reject(`${name} is not allowed`);
      const args = this.callArgs(true);
      let sql = `${name}(${args.sql})`;
      let inSafe = args.inSafe && IN_LIST_FUNCTIONS.test(name);
      // Parametric aggregates such as quantile(0.9)(x).
      if (this.isOp('(')) {
        const more = this.callArgs(false);
        sql += `(${more.sql})`;
        inSafe = false;
      }
      if (this.acceptWord('OVER')) {
        inSafe = false;
        if (this.acceptOp('(')) {
          sql += ` OVER (${this.windowSpec()})`;
          this.expectOp(')');
        } else {
          sql += ` OVER ${this.name('a window name')}`;
        }
      }
      return { sql, inSafe };
    });
  }

  private callArgs(allowDistinct: boolean): Expr {
    this.expectOp('(');
    if (this.acceptOp(')')) return { sql: '', inSafe: true };
    if (this.isOp('*') && this.isOp(')', 1)) {
      this.pos += 2;
      return { sql: '*', inSafe: false };
    }
    const distinct = allowDistinct && this.acceptWord('DISTINCT') ? 'DISTINCT ' : '';
    const args = this.list(() => this.callArg());
    this.expectOp(')');
    return {
      sql: distinct + args.map((a) => a.sql).join(', '),
      inSafe: !distinct && args.every((a) => a.inSafe),
    };
  }

  private callArg(): Expr {
    // Lambdas: x -> expr or (x, y) -> expr, only as function arguments.
    if (this.peek().kind === 'word' && this.isOp('->', 1)) {
      const param = this.name('a lambda parameter');
      this.pos++;
      return { sql: `${param} -> ${this.expr().sql}`, inSafe: false };
    }
    if (this.isOp('(')) {
      let i = 1;
      while (this.peek(i).kind === 'word' && this.isOp(',', i + 1)) i += 2;
      if (this.peek(i).kind === 'word' && this.isOp(')', i + 1) && this.isOp('->', i + 2)) {
        this.pos++;
        const params = this.list(() => this.name('a lambda parameter'));
        this.expectOp(')');
        this.expectOp('->');
        return { sql: `(${params.join(', ')}) -> ${this.expr().sql}`, inSafe: false };
      }
    }
    return this.expr();
  }

  // Type names for CAST, e.g. Nullable(String), DateTime64(3), Tuple(a String).
  private type(): string {
    return this.nested(() => {
      const t = this.next();
      if (t.kind !== 'word') this.unexpected('a type name');
      if (!this.acceptOp('(')) return t.text;
      const args = this.list(() => {
        const arg = this.peek();
        if (arg.kind === 'number' || arg.kind === 'string') return this.next().text;
        if (arg.kind === 'word' && this.peek(1).kind === 'word') {
          return `${this.name('a field name')} ${this.type()}`;
        }
        return this.type();
      });
      this.expectOp(')');
      return `${t.text}(${args.join(', ')})`;
    });
  }
}

/**
 * Validates model-written SQL and rebuilds it so it can only read allow-listed tables,
 * only the requesting project's rows, and a bounded number of rows.
 */
export function buildScopedCopilotSql(sql: string, segmentId: string): string {
  if (!SEGMENT_ID_PATTERN.test(segmentId || '')) {
    reject('no project segment to scope the query to');
  }
  const scoped = new ScopedQueryBuilder(tokenize(sql), segmentId).build();
  return `SELECT * FROM (${scoped}) LIMIT ${COPILOT_SQL_ROW_LIMIT} SETTINGS max_execution_time = ${COPILOT_SQL_MAX_EXECUTION_SECONDS}`;
}
