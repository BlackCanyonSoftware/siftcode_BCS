import type { GrammarId } from '../registry.js';

/**
 * The language-neutral view of a source file that rules run against. Language adapters fill it
 * from a syntax tree; rules never see tree-sitter types, so one rule works for every language.
 */
export interface CodeFile {
  /** Path relative to the scan root, with forward slashes. */
  readonly path: string;
  /** Name shown to users, e.g. "TypeScript". */
  readonly language: string;
  readonly grammar: GrammarId;
  /** Physical lines, not counting the empty "line" after a trailing newline. */
  readonly lineCount: number;
  /** Measurements of the whole file. */
  readonly metrics: CodeMetrics;
  readonly units: readonly CodeUnit[];
  /** Named classes, structs, and records, with the facts the design rules use. */
  readonly classes: readonly ClassFact[];
  /** What the file imports and calls, for rules that look across the whole project. */
  readonly usage: FileUsage;
}

/** What a file imports and calls. Comments and strings never appear here: it is read from the syntax. */
export interface FileUsage {
  /** Every import, as written (`requests`, `./util`, `System.Net.Http`), in file order. */
  readonly imports: readonly ImportFact[];
  /** The namespaces the file declares (C#), each once, sorted; empty for other languages. */
  readonly namespaces: readonly string[];
  /** Every distinct callee, sorted by callee. */
  readonly calls: readonly CalledName[];
}

/** One callee and how often the file calls it. */
export interface CalledName {
  /** `struct.unpack`, `buf.readUInt32LE`, `fetch`. */
  readonly callee: string;
  /** The last part of `callee`. */
  readonly name: string;
  /** Everything before the last part, or '' for a bare call. */
  readonly receiver: string;
  /** True for `new Foo(...)`. */
  readonly isNew: boolean;
  /** The line of the first call. */
  readonly line: number;
  readonly count: number;
}

/**
 * A file as rules see it: the summary plus facts that are only needed while rules run (every
 * import and member-access chain), which are dropped afterwards to keep reports small.
 */
export interface AnalyzedFile extends CodeFile {
  readonly facts: FileFacts;
}

export interface FileFacts {
  readonly imports: readonly ImportFact[];
  readonly chains: readonly MemberChain[];
  /** Every function call and object creation, with the shape of its arguments. */
  readonly calls: readonly CallFact[];
  /** Every place a name is given a value: declarations, assignments, object entries, keyword arguments. */
  readonly namedValues: readonly NamedValueFact[];
  /** Every `name += value` in JavaScript, TypeScript, and Python (C# keeps them in `namedValues`). */
  readonly appends: readonly NamedValueFact[];
  /** String literals of at least 16 characters (shorter ones cannot hold what rules look for). */
  readonly strings: readonly StringFact[];
  /** Comments that contain `siftcode-ignore`: the only comments any rule or the scan itself reads. */
  readonly directives: readonly DirectiveComment[];
  /** C# namespaces the file declares; empty for other languages. */
  readonly namespaces: readonly string[];
  /** JSX elements (JavaScript, TypeScript, TSX); empty for other languages. */
  readonly elements: readonly ElementFact[];
}

/** One JSX attribute: `alt="x"`, `tabIndex={3}`, `onClick={go}`, or a bare `hidden`. */
export interface AttributeFact {
  readonly name: string;
  /** How it is given: no value, a string, a number, or an expression (`{cond}`, a template). */
  readonly value: 'none' | 'string' | 'number' | 'expression';
  /** The string without quotes, the number, or the source of the expression. Truncated. */
  readonly text: string;
}

/** One JSX element, as seen from its opening tag. */
export interface ElementFact {
  /** `div`, `img`, `Button`, `Foo.Bar`. */
  readonly tag: string;
  readonly line: number;
  readonly attributes: readonly AttributeFact[];
  /** True when `{...props}` is spread into the element: any attribute may be among them. */
  readonly hasSpread: boolean;
  readonly selfClosing: boolean;
  /** What is inside: whether there is text, how many `{...}` expressions, and the child tags. */
  readonly children: {
    readonly text: boolean;
    readonly expressions: number;
    readonly elements: readonly string[];
  };
  /** The tags of the elements this one is inside, nearest first. */
  readonly ancestors: readonly string[];
}

export interface DirectiveComment {
  readonly startLine: number;
  readonly endLine: number;
  /** The comment as written, with its delimiters: a line comment, a hash comment, or a block comment. */
  readonly text: string;
}

export type ValueKind =
  | 'string' // a constant string, however it is written (also `"a" + "b"`)
  | 'dynamic-string' // a string built from something not constant: `"a" + x`, `f"a{x}"`, `"a%s" % x`
  | 'number'
  | 'boolean'
  | 'null'
  | 'name' // an identifier or dotted name: `x`, `ssl.CERT_NONE`
  | 'object' // an object or dictionary literal
  | 'other';

/** The shape of an expression, as far as rules need it. Never the whole expression tree. */
export interface ValueFact {
  readonly kind: ValueKind;
  /**
   * For a `string`, its content; for a `dynamic-string`, the constant parts joined; for any other
   * kind, the source text. Truncated.
   */
  readonly text: string;
  /** Entries of an object or dictionary literal whose keys are plain names or strings. */
  readonly props?: readonly PropFact[];
  /**
   * For a `dynamic-string`, the source of each expression spliced into it, in order: the operands
   * of `"a" + x`, the `{x}` of an f-string or template, the arguments of `.format` and
   * `string.Format`. Each is truncated.
   */
  readonly parts?: readonly string[];
}

export interface PropFact {
  readonly key: string;
  readonly value: ValueFact;
}

export interface ArgumentFact {
  /** The keyword or named-argument name (`shell` in `run(cmd, shell=True)`), if it has one. */
  readonly name?: string;
  readonly value: ValueFact;
}

export interface CallFact {
  /** `os.system`, `child_process.exec`, `eval`; `…` stands for a part that is not a plain name. */
  readonly callee: string;
  /** The last part: `system`, `exec`, `eval`. For `new Foo()`, `Foo`. */
  readonly name: string;
  /** Everything before the last part: `os`, `child_process`, or '' for a bare call. */
  readonly receiver: string;
  /** True for `new Foo(...)` and `new Foo`. */
  readonly isNew: boolean;
  readonly args: readonly ArgumentFact[];
  readonly line: number;
}

export interface NamedValueFact {
  /** The full dotted name that receives the value: `password`, `this.apiKey`, `process.env.X`. */
  readonly target: string;
  /** The last part of `target`. */
  readonly name: string;
  readonly value: ValueFact;
  readonly line: number;
}

export interface StringFact {
  /** The content without quotes, truncated. */
  readonly value: string;
  readonly line: number;
}

/** One module a file depends on. */
export interface ImportFact {
  /** The module as written: `lodash`, `./util`, `os.path`, `..pkg`, `System.IO`. */
  readonly module: string;
  /** Names the import makes available (for a C# `using`, the namespace's first segment). */
  readonly bindings: readonly string[];
  readonly line: number;
}

/** One step along a chain: `.name` or `.name(...)`. */
export interface MemberHop {
  readonly name: string;
  /** True when the member is called, as in `.name(...)`. */
  readonly call: boolean;
}

/**
 * An expression that follows members from one object to another, such as
 * `order.customer.address.city` or `repo.find(id).owner.name()`. Calls and indexing in the middle
 * are part of the chain; only the member hops are recorded.
 */
export interface MemberChain {
  /** What the chain starts from: a name, `this` or `self`, `f()` for a call result, or `…`. */
  readonly root: string;
  readonly rootKind: 'name' | 'self' | 'other';
  /** In reading order, nearest the root first. Never empty. */
  readonly hops: readonly MemberHop[];
  /**
   * The chain is a whole statement and its value is thrown away (`builder.Property().IsRequired();`):
   * it does something, rather than navigating to a value that is then used.
   */
  readonly discarded: boolean;
  readonly startLine: number;
  readonly endLine: number;
}

export type ClassKind = 'class' | 'struct' | 'record';

export interface ClassFact {
  readonly name: string;
  readonly kind: ClassKind;
  readonly startLine: number;
  readonly endLine: number;
  /** Methods, including static ones; not constructors. */
  readonly methods: number;
  /** Fields and properties (and, in Python and JavaScript, attributes assigned through `this`/`self`). */
  readonly fields: number;
  readonly cohesion: ClassCohesion;
}

/**
 * How well a class's instance methods work together (LCOM4). Only methods that use the class's own
 * state, or are used by one that does, take part. `components` is how many separate groups they
 * form when methods that touch the same member are joined: 1 is cohesive, 2 or more means the class
 * holds groups that do not share state.
 */
export interface ClassCohesion {
  readonly methods: number;
  readonly components: number;
}

export type UnitKind = 'function' | 'method';

/**
 * A named function or method. Anonymous callbacks and lambdas are not units: they are measured as
 * part of the code that contains them. Lines are 1-based and inclusive.
 */
export interface CodeUnit {
  readonly kind: UnitKind;
  readonly name: string;
  readonly startLine: number;
  readonly endLine: number;
  /** The names its parameters bind (destructured ones included; not `self`, `cls`, `this`). */
  readonly parameterNames: readonly string[];
  readonly metrics: UnitMetrics;
}

/** Raw Halstead counts: operators are keywords and operator symbols, operands are names and literals. */
export interface HalsteadCounts {
  readonly distinctOperators: number;
  readonly distinctOperands: number;
  readonly totalOperators: number;
  readonly totalOperands: number;
}

/** Halstead's software-science measures, derived from the counts. */
export interface HalsteadMetrics extends HalsteadCounts {
  /** n = distinct operators + distinct operands */
  readonly vocabulary: number;
  /** N = total operators + total operands */
  readonly length: number;
  /** V = N * log2(n) */
  readonly volume: number;
  /** D = (distinct operators / 2) * (total operands / distinct operands) */
  readonly difficulty: number;
  /** E = D * V */
  readonly effort: number;
}

/**
 * What is measured about any stretch of code (a function or a whole file). A nested function is
 * part of the code around it, so its decisions and tokens count toward the enclosing function too.
 */
export interface CodeMetrics {
  /** Lines containing at least one token other than a comment. */
  readonly codeLines: number;
  /** McCabe cyclomatic complexity: 1 plus the number of decision points. */
  readonly cyclomatic: number;
  readonly halstead: HalsteadMetrics;
  /** 0 (hard to maintain) to 100 (easy), Visual Studio's variant of the Maintainability Index. */
  readonly maintainabilityIndex: number;
}

export interface UnitMetrics extends CodeMetrics {
  /** Declared parameters, not counting a receiver (`self`, `cls`, TypeScript `this`, C# `this`). */
  readonly parameters: number;
  /** Deepest nesting of control structures (`else if` does not add a level). 0 means none. */
  readonly maxNesting: number;
}
