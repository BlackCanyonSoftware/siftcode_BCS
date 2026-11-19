import { z } from 'zod';
import type {
  AnalyzedFile,
  CallFact,
  NamedValueFact,
  ValueFact,
} from '../../languages/model/types.js';
import { defineRule } from '../define.js';
import type { RuleHit } from '../types.js';
import { isTestFile } from '../shared.js';
import {
  cheatSheet,
  cwe,
  firstArgument,
  importsModule,
  keywordArgument,
  lastValueBefore,
  optionsEntry,
  owaspTop10,
  plain,
} from './shared.js';
import { provenanceOfAll } from './taint.js';

/** A command that is not fixed: built from a variable, or passed in as one. */
function isVariable(value: ValueFact | undefined): boolean {
  if (!value) {
    return false;
  }
  if (value.kind === 'dynamic-string' || value.kind === 'name') {
    return true;
  }
  // A list of constant strings (`["ls", "-l"]`) is as fixed as a string.
  const constantList = /^\[\s*(?:(?:'[^']*'|"[^"]*")\s*,?\s*)+\]$/.test(value.text);
  return value.kind === 'other' && !constantList;
}

const isTrue = (value: ValueFact | undefined): boolean =>
  value?.kind === 'boolean' && /^true$/i.test(value.text);

/** Python calls that always hand their argument to a shell. */
const PYTHON_SHELL_CALLS = new Set([
  'os.system',
  'os.popen',
  'commands.getoutput',
  'commands.getstatusoutput',
  'subprocess.getoutput',
  'subprocess.getstatusoutput',
]);
const PYTHON_SUBPROCESS = new Set(
  ['call', 'run', 'popen', 'check_call', 'check_output'].map((name) => `subprocess.${name}`),
);

/**
 * True when the call is made on `child_process` as the file imported it: `cp.exec(...)` after
 * `const cp = require('child_process')`, or a bare `exec(...)` after importing it by name. A
 * regular expression's `.exec()` in the same file is not.
 */
function isChildProcessCall(file: AnalyzedFile, call: CallFact): boolean {
  const bindings = file.facts.imports
    .filter((entry) => entry.module.replace(/^node:/, '') === 'child_process')
    .flatMap((entry) => entry.bindings);
  const receiverRoot = call.receiver.split('.')[0] ?? '';
  return call.receiver === '' ? bindings.includes(call.name) : bindings.includes(receiverRoot);
}

/** The command a call runs when it is built from a variable, else nothing. */
function variableCommand(command: ValueFact | undefined): ValueFact[] {
  return command !== undefined && isVariable(command) ? [command] : [];
}

function javascriptHit(file: AnalyzedFile, call: CallFact): ValueFact[] {
  if (!isChildProcessCall(file, call)) {
    return [];
  }
  const name = plain(call.name);
  const command = firstArgument(call);
  if (name === 'exec' || name === 'execsync') {
    return variableCommand(command);
  }
  const spawns = ['spawn', 'spawnsync', 'execfile', 'execfilesync'].includes(name);
  return spawns && isTrue(optionsEntry(call, 'shell')) ? variableCommand(command) : [];
}

function pythonHit(call: CallFact): ValueFact[] {
  const callee = call.callee.toLowerCase();
  if (PYTHON_SHELL_CALLS.has(callee)) {
    return variableCommand(firstArgument(call));
  }
  return PYTHON_SUBPROCESS.has(callee) && isTrue(keywordArgument(call, 'shell'))
    ? variableCommand(firstArgument(call))
    : [];
}

function csharpHit(file: AnalyzedFile, call: CallFact): ValueFact[] {
  if (!importsModule(file, 'System.Diagnostics')) {
    return [];
  }
  const starts =
    call.callee === 'Process.Start' || (call.isNew && call.name === 'ProcessStartInfo');
  return starts
    ? call.args.map((arg) => arg.value).filter((value) => value.kind === 'dynamic-string')
    : [];
}

/**
 * `new ProcessStartInfo { Arguments = "-c " + user }` and `info.FileName = $"{user}.exe"`: the
 * properties that name the program and its arguments, set to a string built from a variable. They
 * appear as named values, not as arguments of the creation, so they are looked for in files that use
 * `System.Diagnostics`. A local variable is followed to the string it was last given in the same
 * method (`var args = $"-i {path}"; ... Arguments = args`); a parameter or a field is not flagged,
 * because what reaches it needs data-flow analysis (TD-12).
 */
function processStartInfoHits(file: AnalyzedFile) {
  if (file.grammar !== 'csharp' || !importsModule(file, 'System.Diagnostics')) {
    return [];
  }
  const builtValue = (entry: NamedValueFact): ValueFact | undefined => {
    const given =
      entry.value.kind === 'name' ? lastValueBefore(file, entry.value.text, entry.line) : undefined;
    return [entry.value, given].find((value) => value?.kind === 'dynamic-string');
  };
  return file.facts.namedValues
    .filter((entry) => /(?:^|\.)(?:FileName|Arguments)$/.test(entry.name))
    .flatMap((entry) => {
      const value = builtValue(entry);
      const property = entry.name.split('.').pop() ?? entry.name;
      return value === undefined
        ? []
        : hitsFor(
            file,
            [value],
            entry.line,
            `ProcessStartInfo.${property} is built from`,
            `ProcessStartInfo.${property}`,
          );
    });
}

/**
 * A hit for a command made from `values`, unless every one is constant; one read from a request or
 * from user input is a certain case.
 */
function hitsFor(
  file: AnalyzedFile,
  values: readonly ValueFact[],
  line: number,
  lead: string,
  key: string,
): RuleHit[] {
  const provenance = provenanceOfAll(file, values, line);
  if (values.length === 0 || provenance === 'constant') {
    return [];
  }
  const source =
    provenance === 'input' ? 'a value read from the request or from user input' : 'a variable';
  return [
    {
      startLine: line,
      endLine: line,
      message: `${lead} ${source}.`,
      key,
      ...(provenance === 'input' ? { confidence: 'high' as const } : {}),
    },
  ];
}

export const commandInjection = defineRule({
  meta: {
    id: 'SC-SEC-003',
    title: 'Operating system command is built from a variable (command injection)',
    category: 'security',
    defaultSeverity: 'warning',
    confidence: 'medium',
    heuristic: true,
    standards: [
      cwe(78, 'Improper Neutralization of Special Elements used in an OS Command'),
      owaspTop10('A03', 'Injection', 'A03_2021-Injection'),
      cheatSheet('OS Command Injection Defense', 'OS_Command_Injection_Defense_Cheat_Sheet'),
    ],
    rationale:
      "When part of a command line comes from a variable, whoever controls it can add commands of their own, and the command runs with the program's privileges.",
    suggestion: {
      summary:
        'Do not use a shell: pass the program and its arguments as separate values (an argument list), and validate anything that comes from outside.',
      before: 'subprocess.run("ls " + directory, shell=True)',
      after: 'subprocess.run(["ls", directory])',
    },
  },
  options: z.strictObject({}),
  check(file) {
    if (isTestFile(file.path)) {
      return [];
    }
    const callHits = file.facts.calls.flatMap((call) => {
      const commands =
        file.grammar === 'python'
          ? pythonHit(call)
          : file.grammar === 'csharp'
            ? csharpHit(file, call)
            : javascriptHit(file, call);
      return hitsFor(
        file,
        commands,
        call.line,
        `${call.callee}() runs a command that is built from`,
        call.callee,
      );
    });
    return [...callHits, ...processStartInfoHits(file)];
  },
});
