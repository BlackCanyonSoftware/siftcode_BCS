import { z } from 'zod';
import type { AnalyzedFile, CallFact, ValueFact } from '../../languages/model/types.js';
import { defineRule } from '../define.js';
import type { RuleHit } from '../types.js';
import { isTestFile } from '../shared.js';
import { cheatSheet, cwe, firstArgument, lastValueBefore, owaspTop10, plain } from './shared.js';
import { type Provenance, provenanceOf } from './taint.js';

/** Methods whose first argument is an SQL statement, across the common database libraries. */
const SQL_METHODS = new Set(
  [
    'execute',
    'executemany',
    'executescript',
    'query',
    'raw',
    'rawquery',
    'exec',
    'execsql',
    'executesql',
    'executereader',
    'executenonquery',
    'executescalar',
    'executereaderasync',
    'executenonqueryasync',
    'executescalarasync',
    'fromsqlraw',
    'executesqlraw',
    'queryrawunsafe',
    'executerawunsafe',
    'readsql',
    'readsqlquery',
    'prepare',
  ].map(plain),
);

/** C# command classes whose constructor takes the SQL text. */
const COMMAND_CLASSES = new Set(
  [
    'SqlCommand',
    'OleDbCommand',
    'OdbcCommand',
    'MySqlCommand',
    'NpgsqlCommand',
    'SqliteCommand',
    'OracleCommand',
  ].map(plain),
);

/** The fixed parts of a string read like SQL: a verb and a clause word. */
export function looksLikeSql(text: string): boolean {
  return (
    /\b(select|insert|update|delete)\b/i.test(text) &&
    /\b(from|into|set|where|values)\b/i.test(text)
  );
}

/** `string.Format(stub, a, b)`: the format string is a variable, so the value is only its source text. */
const FORMAT_OF_NAME = /^(?:string|String)\.Format\(\s*([A-Za-z_]\w*)\s*,/;

/**
 * Whether `value`, found at `line`, is a string built from something not constant that reads like
 * SQL: `"SELECT ..." + x`, `string.Format("SELECT ... {0}", x)`, or `string.Format(stub, x)` where
 * `stub` was last given an SQL text.
 */
function isBuiltSql(file: AnalyzedFile, value: ValueFact | undefined, line: number): boolean {
  if (value?.kind === 'dynamic-string') {
    return looksLikeSql(value.text);
  }
  const template = value?.kind === 'other' ? FORMAT_OF_NAME.exec(value.text)?.[1] : undefined;
  const text = template === undefined ? undefined : lastValueBefore(file, template, line);
  return text?.kind === 'string' && looksLikeSql(text.text);
}

/**
 * Where the built SQL statement passed to `call` gets what is spliced into it, or undefined when the
 * statement is not built.
 */
function builtStatement(file: AnalyzedFile, call: CallFact): Provenance | undefined {
  const statement = firstArgument(call);
  if (!statement) {
    return undefined;
  }
  if (isBuiltSql(file, statement, call.line)) {
    return provenanceOf(file, statement, call.line);
  }
  // `sql = "SELECT ..." + x; cursor.execute(sql)`: look at what the variable was last given.
  const given =
    statement.kind === 'name' ? lastValueBefore(file, statement.text, call.line) : undefined;
  return given && isBuiltSql(file, given, call.line)
    ? provenanceOf(file, given, call.line)
    : undefined;
}

/** A hit for `where`, unless everything spliced in is constant; a value from a request is certain. */
function hitFor(
  provenance: Provenance | undefined,
  line: number,
  what: string,
  key: string,
): RuleHit[] {
  if (provenance === undefined || provenance === 'constant') {
    return [];
  }
  const source =
    provenance === 'input' ? 'a value read from the request or from user input' : 'a variable';
  return [
    {
      startLine: line,
      endLine: line,
      message: `${what} an SQL statement that is built from ${source}.`,
      key,
      ...(provenance === 'input' ? { confidence: 'high' as const } : {}),
    },
  ];
}

export const sqlInjection = defineRule({
  meta: {
    id: 'SC-SEC-002',
    title: 'SQL statement is built from a variable (SQL injection)',
    category: 'security',
    defaultSeverity: 'warning',
    confidence: 'medium',
    heuristic: true,
    standards: [
      cwe(89, 'Improper Neutralization of Special Elements used in an SQL Command'),
      owaspTop10('A03', 'Injection', 'A03_2021-Injection'),
      cheatSheet('SQL Injection Prevention', 'SQL_Injection_Prevention_Cheat_Sheet'),
    ],
    rationale:
      'When a value is joined into an SQL statement as text, whoever controls the value can change what the statement does, up to reading or destroying the whole database.',
    suggestion: {
      summary:
        'Keep the statement constant and pass values as parameters (placeholders), so the database never reads them as SQL.',
      before: 'cursor.execute("SELECT * FROM users WHERE id = " + user_id)',
      after: 'cursor.execute("SELECT * FROM users WHERE id = %s", (user_id,))',
    },
  },
  options: z.strictObject({}),
  check(file) {
    if (isTestFile(file.path)) {
      return [];
    }
    const hits: RuleHit[] = [];
    for (const call of file.facts.calls) {
      const isSqlCall = call.isNew
        ? COMMAND_CLASSES.has(plain(call.name))
        : SQL_METHODS.has(plain(call.name));
      if (isSqlCall) {
        hits.push(
          ...hitFor(builtStatement(file, call), call.line, `${call.callee}() runs`, call.callee),
        );
      }
    }
    // C#: `command.CommandText = "SELECT ... " + id;`
    for (const entry of file.facts.namedValues) {
      if (entry.name === 'CommandText' && isBuiltSql(file, entry.value, entry.line)) {
        const provenance = provenanceOf(file, entry.value, entry.line);
        hits.push(...hitFor(provenance, entry.line, 'CommandText is set to', 'CommandText'));
      }
    }
    return hits;
  },
});
