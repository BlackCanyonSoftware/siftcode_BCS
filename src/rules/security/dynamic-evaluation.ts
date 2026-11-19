import { z } from 'zod';
import type { CallFact, ValueFact } from '../../languages/model/types.js';
import { defineRule } from '../define.js';
import { isTestFile } from '../shared.js';
import { cheatSheet, cwe, firstArgument, isConstant, owaspTop10 } from './shared.js';
import { provenanceOf } from './taint.js';

/** Calls that run text as code, by grammar family. */
const JAVASCRIPT_EVAL = new Set(['eval', 'window.eval', 'global.eval', 'globalThis.eval']);
const JAVASCRIPT_VM = new Set(
  ['runInNewContext', 'runInThisContext', 'runInContext'].map((name) => `vm.${name}`),
);
const PYTHON_EVAL = new Set(['eval', 'exec']);
const CSHARP_SCRIPT = new Set(['CSharpScript.EvaluateAsync', 'CSharpScript.RunAsync']);

/** `new Function(args..., body)`: the last argument is the code. */
function functionBody(call: CallFact): ValueFact | undefined {
  return call.name === 'Function' ? call.args.at(-1)?.value : undefined;
}

/** The first argument of `call` when it is one of `names`. */
function codeOf(names: ReadonlySet<string>, call: CallFact): ValueFact | undefined {
  return names.has(call.callee) ? firstArgument(call) : undefined;
}

/** The text a call runs as code, or undefined when the call does not run text. */
function evaluatedText(grammar: string, call: CallFact): ValueFact | undefined {
  switch (grammar) {
    case 'python':
      return codeOf(PYTHON_EVAL, call);
    case 'csharp':
      return codeOf(CSHARP_SCRIPT, call);
    default:
      return functionBody(call) ?? codeOf(JAVASCRIPT_EVAL, call) ?? codeOf(JAVASCRIPT_VM, call);
  }
}

export const dynamicEvaluation = defineRule({
  meta: {
    id: 'SC-SEC-004',
    title: 'Code is built and run at run time (code injection)',
    category: 'security',
    defaultSeverity: 'warning',
    confidence: 'medium',
    heuristic: true,
    standards: [
      cwe(
        95,
        "Improper Neutralization of Directives in Dynamically Evaluated Code ('Eval Injection')",
      ),
      owaspTop10('A03', 'Injection', 'A03_2021-Injection'),
      cheatSheet('Injection Prevention', 'Injection_Prevention_Cheat_Sheet'),
    ],
    rationale:
      'Running text as code lets anyone who controls the text run their own code with the full privileges of the program. It also defeats static analysis and makes the code hard to follow.',
    suggestion: {
      summary:
        'Avoid evaluating text. Parse data with a data parser (JSON, `ast.literal_eval`), and replace computed code with a lookup table or a function chosen from a fixed set.',
      before: 'const result = eval(userExpression);',
      after: [
        'const operations = { add: (a, b) => a + b, subtract: (a, b) => a - b };',
        'const result = operations[name](a, b);',
      ].join('\n'),
    },
  },
  options: z.strictObject({}),
  check(file) {
    if (isTestFile(file.path)) {
      return [];
    }
    return file.facts.calls.flatMap((call) => {
      const code = evaluatedText(file.grammar, call);
      const provenance =
        code === undefined || isConstant(code) ? 'constant' : provenanceOf(file, code, call.line);
      const what =
        provenance === 'input' ? 'read from the request or from user input' : 'built at run time';
      return provenance === 'constant'
        ? []
        : [
            {
              startLine: call.line,
              endLine: call.line,
              message: `${call.isNew ? 'new ' : ''}${call.callee}() runs code that is ${what}.`,
              key: call.callee,
              ...(provenance === 'input' ? { confidence: 'high' as const } : {}),
            },
          ];
    });
  },
});
