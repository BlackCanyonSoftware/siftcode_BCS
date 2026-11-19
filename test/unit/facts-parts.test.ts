import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SyntaxParser } from '../../src/languages/parser.js';
import type { GrammarId } from '../../src/languages/registry.js';
import { parseOk } from '../helpers/parse.js';

let parser: SyntaxParser;

beforeAll(async () => {
  parser = await SyntaxParser.create();
});

afterAll(() => {
  parser.dispose();
});

/** The parts of the first argument of the first call, or of the first named value. */
async function partsOfCall(grammar: GrammarId, source: string): Promise<readonly string[]> {
  const { facts } = await parseOk(parser, grammar, source);
  const value = facts.calls[0]?.args[0]?.value;
  expect(value?.kind).toBe('dynamic-string');
  return value?.parts ?? [];
}

describe('the parts of a built string (US-045)', () => {
  it.each<[string, GrammarId, string, string[]]>([
    ['concatenation', 'javascript', "db.query('a ' + id + ' b ' + n);", ['id', 'n']],
    ['a template', 'javascript', 'db.query(`a ${id} b ${x.y}`);', ['id', 'x.y']],
    ['a Python f-string', 'python', 'db.execute(f"a {uid} b {int(n)!r:>4}")', ['uid', 'int(n)']],
    ['Python percent formatting', 'python', 'db.execute("a %s" % uid)', ['uid']],
    ['Python str.format', 'python', 'db.execute("a {} {k}".format(uid, k=name))', ['uid', 'name']],
    [
      'a C# interpolation',
      'csharp',
      'class C { void M() { Run($"a {id} b {n:D2}"); } }',
      ['id', 'n'],
    ],
    [
      'C# string.Format',
      'csharp',
      'class C { void M() { Run(string.Format("a {0} {1}", id, n)); } }',
      ['id', 'n'],
    ],
    [
      'a nested built string',
      'javascript',
      "db.query('a ' + `b ${inner}` + other);",
      ['inner', 'other'],
    ],
  ])('lists what is spliced in: %s', async (_name, grammar, source, expected) => {
    expect(await partsOfCall(grammar, source)).toEqual(expected);
  });
});

describe('augmented assignments (US-045)', () => {
  it.each<[string, GrammarId, string]>([
    ['JavaScript', 'javascript', "function f() { let q = 'a'; q += x; }"],
    ['Python', 'python', 'def f():\n    q = "a"\n    q += x\n'],
  ])('%s records `+=` with what is appended', async (_name, grammar, source) => {
    const { facts } = await parseOk(parser, grammar, source);

    expect(facts.appends.map((entry) => [entry.target, entry.value.text, entry.line])).toEqual([
      ['q', 'x', grammar === 'python' ? 3 : 1],
    ]);
  });
});

describe('parameter names of a function (US-045)', () => {
  it.each<[string, GrammarId, string, string[]]>([
    [
      'JavaScript',
      'javascript',
      'function f(a, { b }, c = 1, ...rest) {}',
      ['a', 'b', 'c', 'rest'],
    ],
    ['an arrow function', 'typescript', 'const f = (a: string, b?: number) => a;', ['a', 'b']],
    ['a bare arrow parameter', 'javascript', 'const f = x => x;', ['x']],
    [
      'Python, without self',
      'python',
      'class A:\n    def f(self, a, b: int, c=1, d: str = "x", *args, **kw): pass\n',
      ['a', 'b', 'c', 'd', 'args', 'kw'],
    ],
    [
      'C#',
      'csharp',
      'class C { void M(string a, int b = 1, params int[] rest) {} }',
      ['a', 'b', 'rest'],
    ],
  ])('%s', async (_name, grammar, source, expected) => {
    const { units } = await parseOk(parser, grammar, source);

    expect(units[0]?.parameterNames).toEqual(expected);
  });
});
