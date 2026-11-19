import { z } from 'zod';
import type { AnalyzedFile, CallFact, ValueFact } from '../../languages/model/types.js';
import { defineRule } from '../define.js';
import { isTestFile, lastValueBefore } from '../shared.js';
import { cheatSheet, cwe, firstArgument, importsModule, owaspTop10 } from './shared.js';
import { inputHit, provenanceOf } from './taint.js';

const JAVASCRIPT_CALLS =
  /^(?:fetch|axios|got|axios\.(?:get|post|put|delete|patch|head|request)|got\.(?:get|post|put|delete|patch|head)|https?\.(?:get|request)|superagent\.(?:get|post|put|delete)|needle\.(?:get|post|put|delete))$/;

const PYTHON_CALLS =
  /^(?:(?:requests|httpx)\.(?:get|post|put|delete|patch|head|options)|urlopen|urllib\.request\.urlopen|urllib\.urlopen)$/;

/** .NET methods that take the address as their first argument. */
const CSHARP_METHODS = new Set([
  'GetAsync',
  'GetStringAsync',
  'GetByteArrayAsync',
  'GetStreamAsync',
  'PostAsync',
  'PutAsync',
  'DeleteAsync',
  'PatchAsync',
  'DownloadString',
  'DownloadStringAsync',
  'DownloadFile',
  'DownloadFileAsync',
  'DownloadData',
  'OpenRead',
]);

function isRequestCall(file: AnalyzedFile, call: CallFact): boolean {
  switch (file.grammar) {
    case 'python':
      return PYTHON_CALLS.test(call.callee);
    case 'csharp':
      return (
        importsModule(file, 'System.Net', 'System.Net.Http') &&
        (CSHARP_METHODS.has(call.name) || /^(?:Http)?WebRequest\.Create$/.test(call.callee))
      );
    default:
      return JAVASCRIPT_CALLS.test(call.callee);
  }
}

/** The address as the code last gave it: a name is followed to what it was built as. */
function addressOf(file: AnalyzedFile, call: CallFact): ValueFact | undefined {
  const address = firstArgument(call);
  const given =
    address?.kind === 'name' ? lastValueBefore(file, address.text, call.line) : undefined;
  return given ?? address;
}

/** The fixed part of the address already names the host (`https://api.example.com/` + id). */
const FIXED_HOST = /^[a-z][a-z0-9+.-]*:\/\/[^/\s]+/i;

export const requestForgery = defineRule({
  meta: {
    id: 'SC-SEC-009',
    title: 'A server fetches an address the requester chose (SSRF)',
    category: 'security',
    defaultSeverity: 'warning',
    confidence: 'medium',
    heuristic: true,
    standards: [
      cwe(918, 'Server-Side Request Forgery (SSRF)'),
      owaspTop10(
        'A10',
        'Server-Side Request Forgery (SSRF)',
        'A10_2021-Server-Side_Request_Forgery_%28SSRF%29',
      ),
      cheatSheet(
        'Server-Side Request Forgery Prevention',
        'Server_Side_Request_Forgery_Prevention_Cheat_Sheet',
      ),
    ],
    rationale:
      "When the address a server fetches comes from the requester, they can point it at services only the server can reach (an internal admin page, a cloud metadata endpoint) and read the answer, using the server's network position and credentials.",
    suggestion: {
      summary:
        'Do not fetch an address taken from a request. Pick it from a fixed list by name, or parse it and allow only known hosts (and refuse private and link-local addresses) before the request.',
      before: 'const page = await fetch(req.query.url);',
      after: [
        "const SOURCES = { news: 'https://api.example.com/news' };",
        'const page = await fetch(SOURCES[req.query.source] ?? SOURCES.news);',
      ].join('\n'),
    },
  },
  options: z.strictObject({}),
  check(file) {
    if (isTestFile(file.path)) {
      return [];
    }
    return file.facts.calls.flatMap((call) => {
      const address = isRequestCall(file, call) ? addressOf(file, call) : undefined;
      const hostIsFixed = address?.kind === 'dynamic-string' && FIXED_HOST.test(address.text);
      const fed =
        address !== undefined &&
        !hostIsFixed &&
        provenanceOf(file, address, call.line, { requestOnly: true }) === 'input';
      return fed ? [inputHit(call, 'requests an address')] : [];
    });
  },
});
