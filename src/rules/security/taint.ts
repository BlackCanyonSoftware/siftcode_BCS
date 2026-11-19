import type {
  AnalyzedFile,
  CallFact,
  CodeUnit,
  NamedValueFact,
  ValueFact,
} from '../../languages/model/types.js';
import { enclosingUnit } from '../shared.js';
import type { RuleHit } from '../types.js';

/**
 * Where a value comes from, as far as one file shows (TD-12, ADR 0019).
 *
 * - `constant`: written in the code, or a number made from something (`int(x)`): it cannot carry
 *   text an attacker chose.
 * - `input`: read from a request, the command line, or the console.
 * - `unknown`: anything else, including a parameter, a field, and the result of a call.
 */
export type Provenance = 'constant' | 'input' | 'unknown';

/** Reading what a remote party sent: request objects, the page address, cookies. */
const REQUEST_SOURCES = [
  /\b(?:req|request|ctx)\.(?:query|body|params|headers|cookies|args|form|values|json|get_json|GET|POST|data|files|query_params|path_params|url|path)\b/,
  /\bRequest\.(?:Query|Form|QueryString|Headers|Cookies|Params|Path|RouteValues|Body)\b/,
  /\bHttpContext\.Request\b/,
  /\b(?:location|window\.location)\.(?:search|hash|href)\b/,
  /\bdocument\.(?:cookie|location|URL)\b/,
];

/** What the person running the program typed: the command line and the console. */
const LOCAL_SOURCES = [
  /\b(?:sys|process)\.argv\b/,
  /\binput\s*\(/,
  /\bConsole\.ReadLine\b/,
  /\bEnvironment\.GetCommandLineArgs\b/,
];

const INPUT_SOURCES = [...REQUEST_SOURCES, ...LOCAL_SOURCES];

/** Calls whose result is a number, a boolean, or an identifier of fixed shape, whatever went in. */
const CONSTANT_RESULT = new RegExp(
  '^(?:' +
    [
      '(?:int|float|bool|len|abs|round|ord|hash|id)',
      '(?:Number|Boolean|parseInt|parseFloat|isNaN|Math\\.\\w+|Number\\.parse(?:Int|Float))',
      '(?:int|long|short|byte|double|float|decimal|Int16|Int32|Int64|Double|Decimal|Boolean|bool)\\.(?:Parse|TryParse)',
      'Convert\\.To(?:Int16|Int32|Int64|Double|Decimal|Boolean|Byte)',
      '(?:Guid\\.NewGuid|uuid\\.uuid4|uuid4|Guid\\.Parse)',
    ].join('|') +
    ')$',
);

/** Calls that pass their text through: what comes out is as safe as what went in. */
const PASSES_THROUGH =
  /^(?:str|String|repr|Path|PurePath|pathlib\.Path|(?:path|posix|win32|os\.path|Path|string)\.(?:join|resolve|normalize|Combine|Concat|Format|format))$/;
const PASSES_THROUGH_METHOD =
  /\.(?:toString|ToString|strip|trim|Trim|lower|upper|toLowerCase|toUpperCase)$/;

const MAX_DEPTH = 8;

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;
const NUMBER = /^-?\d+(?:\.\d+)?$/;
const PLAIN_STRING = /^(?:'[^'\\]*'|"[^"\\]*")$/;

const QUOTES = '"\'`';
const OPENERS = '([{';
const CLOSERS = ')]}';

/**
 * The bracket depth at each character of `text` (a closing bracket at the depth it returns to), or
 * -1 for a character inside a string, so brackets and commas in strings are not counted.
 */
function depths(text: string): number[] {
  const result: number[] = [];
  let depth = 0;
  let quote = '';
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i);
    if (quote !== '' || QUOTES.includes(char)) {
      const closes = char === quote && text.charAt(i - 1) !== '\\';
      quote = quote === '' ? char : closes ? '' : quote;
      result.push(-1);
    } else {
      depth += CLOSERS.includes(char) ? -1 : 0;
      result.push(depth);
      depth += OPENERS.includes(char) ? 1 : 0;
    }
  }
  return result;
}

/** The index of the bracket that closes the one at `open`, or -1. */
function closing(text: string, open: number): number {
  const levels = depths(text);
  const level = levels[open];
  return levels.findIndex(
    (found, i) => i > open && found === level && CLOSERS.includes(text.charAt(i)),
  );
}

/** `callee(args)` where the parenthesis opened after the callee closes at the very end. */
function wholeCall(text: string): { callee: string; args: string } | undefined {
  const open = text.indexOf('(');
  if (open <= 0 || !text.endsWith(')') || closing(text, open) !== text.length - 1) {
    return undefined;
  }
  return { callee: text.slice(0, open).trim(), args: text.slice(open + 1, -1) };
}

/** The pieces of a `(a, b)` or `[a, b]` with top-level commas, or the text itself. */
function elements(text: string): string[] {
  const wrapped = /^[([]/.test(text) && closing(text, 0) === text.length - 1;
  const inner = wrapped ? text.slice(1, -1) : text;
  const levels = depths(inner);
  const pieces: string[] = [];
  let start = 0;
  levels.forEach((level, i) => {
    if (level === 0 && inner.charAt(i) === ',') {
      pieces.push(inner.slice(start, i));
      start = i + 1;
    }
  });
  pieces.push(inner.slice(start));
  return pieces.map((piece) => piece.trim()).filter((piece) => piece !== '');
}

/** The worst of several: input beats unknown beats constant. */
function worst(values: readonly Provenance[]): Provenance {
  if (values.includes('input')) {
    return 'input';
  }
  return values.includes('unknown') ? 'unknown' : 'constant';
}

interface Walk {
  readonly file: AnalyzedFile;
  readonly line: number;
  /** Names being resolved, so `x = x + y` does not loop. */
  readonly resolving: ReadonlySet<string>;
  /** Calls that make any value harmless for the sink being checked (`basename` for a path). */
  readonly neutralizers: RegExp | undefined;
  /** What counts as input. */
  readonly sources: readonly RegExp[];
}

/** Replaces each call to a neutralizing function, arguments included, with `0`. */
function withoutNeutralized(walk: Walk, text: string): string {
  const pattern = walk.neutralizers;
  let result = text;
  for (let match = pattern?.exec(result); match; match = pattern?.exec(result)) {
    const end = closing(result, match.index + match[0].length - 1);
    if (end === -1) {
      break;
    }
    result = `${result.slice(0, match.index)}0${result.slice(end + 1)}`;
  }
  return result;
}

/** The values a name is given in the function around `line`, or in the module when the function gives it none. */
function assignmentsOf(file: AnalyzedFile, name: string, line: number): readonly NamedValueFact[] {
  const unit = enclosingUnit(file, line);
  const all = [...file.facts.namedValues, ...file.facts.appends].filter(
    (entry) => entry.target === name,
  );
  if (unit === undefined) {
    return all;
  }
  const local = all.filter((entry) => entry.line >= unit.startLine && entry.line <= line);
  return local.length > 0
    ? local
    : all.filter((entry) => enclosingUnit(file, entry.line) === undefined);
}

const isParameter = (unit: CodeUnit | undefined, name: string): boolean =>
  unit?.parameterNames.includes(name) ?? false;

function ofName(walk: Walk, name: string, depth: number): Provenance {
  if (walk.resolving.has(name) || depth > MAX_DEPTH) {
    return walk.resolving.has(name) ? 'constant' : 'unknown';
  }
  const unit = enclosingUnit(walk.file, walk.line);
  if (isParameter(unit, name)) {
    return 'unknown';
  }
  const entries = assignmentsOf(walk.file, name, walk.line);
  if (entries.length === 0) {
    return 'unknown';
  }
  const inner = { ...walk, resolving: new Set([...walk.resolving, name]) };
  return worst(
    entries.map((entry) => ofValue({ ...inner, line: entry.line }, entry.value, depth + 1)),
  );
}

const KEYWORD_CONSTANT = /^(?:true|false|null|None|True|False)$/;

/** A number, a quoted string, or a call that turns anything into a number. */
function isFixed(text: string, call: { callee: string } | undefined): boolean {
  return (
    NUMBER.test(text) ||
    PLAIN_STRING.test(text) ||
    KEYWORD_CONSTANT.test(text) ||
    (call !== undefined && CONSTANT_RESULT.test(call.callee))
  );
}

/** What is inside `str(x)` or `x.strip()`, which return what they were given. */
function passedThrough(call: { callee: string; args: string } | undefined): string | undefined {
  if (call === undefined) {
    return undefined;
  }
  if (PASSES_THROUGH_METHOD.test(call.callee)) {
    return call.callee.replace(PASSES_THROUGH_METHOD, '');
  }
  return PASSES_THROUGH.test(call.callee) ? call.args : undefined;
}

/** A name, something taken out of a name, or a list of expressions. */
function ofReference(walk: Walk, text: string, depth: number): Provenance {
  if (IDENTIFIER.test(text)) {
    return ofName(walk, text, depth);
  }
  const parts = elements(text);
  if (parts.length > 1) {
    return worst(parts.map((part) => ofText(walk, part, depth + 1)));
  }
  // `body['id']`, `form.get('id')`, `data.id`: something taken out of a name is input if the name is.
  const base = /^([A-Za-z_$][\w$]*)\s*[.[]/.exec(text)?.[1];
  return base !== undefined && ofName(walk, base, depth) === 'input' ? 'input' : 'unknown';
}

/** One expression written as text: a number, a quoted string, a cast, a request read, or a name. */
function ofText(walk: Walk, raw: string, depth: number): Provenance {
  const text = withoutNeutralized(walk, raw.trim());
  const call = wholeCall(text);
  if (isFixed(text, call)) {
    return 'constant';
  }
  if (walk.sources.some((pattern) => pattern.test(text))) {
    return 'input';
  }
  const inner = passedThrough(call);
  return inner === undefined ? ofReference(walk, text, depth) : ofText(walk, inner, depth + 1);
}

function ofValue(walk: Walk, value: ValueFact, depth: number): Provenance {
  switch (value.kind) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'null':
      return 'constant';
    case 'dynamic-string':
      return value.parts === undefined
        ? 'unknown'
        : worst(value.parts.map((part) => ofText(walk, part, depth + 1)));
    case 'object':
      return 'unknown';
    default:
      return ofText(walk, value.text, depth);
  }
}

/** The worst provenance of several values used at `line`: constant when there are none. */
export function provenanceOfAll(
  file: AnalyzedFile,
  values: readonly ValueFact[],
  line: number,
): Provenance {
  return worst(values.map((value) => provenanceOf(file, value, line)));
}

/** Names of functions that make a value safe for one kind of sink: a call to one is a constant. */
export function neutralizing(names: readonly string[]): RegExp {
  return new RegExp(String.raw`(?:[\w$]+\.)*(?:${names.join('|')})\s*\(`);
}

/** What differs between sinks. */
export interface SinkOptions {
  /** Calls that make a value harmless for this sink (see {@link neutralizing}). */
  readonly neutralizers?: RegExp;
  /** Only what a remote party sent is input; the command line and the console are trusted. */
  readonly requestOnly?: boolean;
}

/**
 * Where `value`, used at `line`, comes from. A name is followed through every value it is given in
 * the same function (or, when the function gives it none, in the module): the answer is the worst of
 * them, so one assignment from a request makes the name input. A parameter is unknown. A call to a
 * function matched by `neutralizers` (see {@link neutralizing}) counts as a constant.
 */
export function provenanceOf(
  file: AnalyzedFile,
  value: ValueFact,
  line: number,
  options: SinkOptions = {},
): Provenance {
  const sources = options.requestOnly ? REQUEST_SOURCES : INPUT_SOURCES;
  const walk = {
    file,
    line,
    resolving: new Set<string>(),
    neutralizers: options.neutralizers,
    sources,
  };
  return ofValue(walk, value, 0);
}

/** The finding for a call that hands a value read from outside to a sensitive operation. */
export function inputHit(call: CallFact, what: string): RuleHit {
  return {
    startLine: call.line,
    endLine: call.line,
    message: `${call.callee}() ${what} that is read from the request or from user input.`,
    key: call.callee,
    confidence: 'high',
  };
}
