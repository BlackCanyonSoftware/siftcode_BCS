import { z } from 'zod';
import type { AnalyzedFile, CallFact } from '../../languages/model/types.js';
import { defineRule } from '../define.js';
import { isTestFile } from '../shared.js';
import { cheatSheet, cwe, owaspTop10 } from './shared.js';
import { inputHit, neutralizing, provenanceOf } from './taint.js';

/** A file operation, and how many of its leading arguments are paths. */
interface Sink {
  readonly callee: RegExp;
  readonly paths: number;
  /** Express's `sendFile` and `download` refuse a path that leaves the folder given as `{ root }`. */
  readonly refusesEscapeFromRoot?: boolean;
}

const JAVASCRIPT_SINKS: readonly Sink[] = [
  {
    callee:
      /^(?:fs|fsPromises|fs\.promises)\.(?:readFile|createReadStream|writeFile|createWriteStream|appendFile|unlink|readdir|rm|rmdir|stat|access|open|mkdir)(?:Sync)?$/,
    paths: 1,
  },
  { callee: /^(?:fs|fsPromises|fs\.promises)\.(?:copyFile|rename)(?:Sync)?$/, paths: 2 },
  {
    callee: /^(?:res|response|reply)\.(?:sendFile|download)$/,
    paths: 1,
    refusesEscapeFromRoot: true,
  },
];

const PYTHON_SINKS: readonly Sink[] = [
  {
    callee:
      /^(?:open|send_file|FileResponse|Path|pathlib\.Path|os\.(?:remove|unlink|rmdir|listdir|makedirs|mkdir|scandir|chdir)|shutil\.rmtree)$/,
    paths: 1,
  },
  { callee: /^(?:os\.(?:rename|replace)|shutil\.(?:copy|copy2|copyfile|move))$/, paths: 2 },
];

const CSHARP_SINKS: readonly Sink[] = [
  { callee: /^(?:File|Directory)\.[A-Z]\w*$/, paths: 1 },
  { callee: /^File\.(?:Copy|Move)$/, paths: 2 },
  { callee: /^(?:FileStream|StreamReader|StreamWriter|FileInfo|DirectoryInfo)$/, paths: 1 },
];

const SINKS: Readonly<Record<AnalyzedFile['grammar'], readonly Sink[]>> = {
  javascript: JAVASCRIPT_SINKS,
  typescript: JAVASCRIPT_SINKS,
  tsx: JAVASCRIPT_SINKS,
  python: PYTHON_SINKS,
  csharp: CSHARP_SINKS,
};

/** Functions that cut a value down to one file name, so it cannot name a folder. */
const FILE_NAME_ONLY = neutralizing([
  'basename',
  'secure_filename',
  'get_valid_filename',
  'GetFileName',
  'GetFileNameWithoutExtension',
]);

const OPTIONS = { neutralizers: FILE_NAME_ONLY, requestOnly: true };

const pathsOf = (call: CallFact, sink: Sink) => call.args.slice(0, sink.paths);

const givesRoot = (call: CallFact): boolean =>
  call.args.some((arg) => arg.value.props?.some((prop) => prop.key === 'root'));

export const pathTraversal = defineRule({
  meta: {
    id: 'SC-SEC-008',
    title: 'A file path is chosen by the requester (path traversal)',
    category: 'security',
    defaultSeverity: 'warning',
    confidence: 'medium',
    heuristic: true,
    standards: [
      cwe(22, "Improper Limitation of a Pathname to a Restricted Directory ('Path Traversal')"),
      owaspTop10('A01', 'Broken Access Control', 'A01_2021-Broken_Access_Control'),
      cheatSheet('Input Validation', 'Input_Validation_Cheat_Sheet'),
    ],
    rationale:
      'A path that contains a value from the requester can be made to climb out of the intended folder with `../`, so the requester reads, overwrites, or deletes files the program was never meant to expose.',
    suggestion: {
      summary:
        'Do not build a path from request input. Take only a file name (`basename`), look it up in a fixed list, or resolve the path and check that it stays inside the folder you meant.',
      before: 'res.sendFile(path.join(root, req.query.name));',
      after: [
        'const target = path.resolve(root, path.basename(req.query.name));',
        'if (!target.startsWith(root + path.sep)) return res.sendStatus(400);',
        'res.sendFile(target);',
      ].join('\n'),
    },
  },
  options: z.strictObject({}),
  check(file) {
    if (isTestFile(file.path)) {
      return [];
    }
    return file.facts.calls.flatMap((call) => {
      const sink = SINKS[file.grammar].find((candidate) => candidate.callee.test(call.callee));
      const fed =
        sink !== undefined &&
        !(sink.refusesEscapeFromRoot && givesRoot(call)) &&
        pathsOf(call, sink).some(
          (arg) => provenanceOf(file, arg.value, call.line, OPTIONS) === 'input',
        );
      return fed ? [inputHit(call, 'uses a file path')] : [];
    });
  },
});
