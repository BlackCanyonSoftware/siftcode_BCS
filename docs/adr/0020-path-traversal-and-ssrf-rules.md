# ADR 0020: Path traversal and SSRF rules

- Status: accepted
- Date: 2026-11-19

## Context

[ADR 0019](0019-taint-for-injection-rules.md) gave the injection rules a way to tell a value read from a request from a constant or a guess. Two more weaknesses in the OWASP Top 10 have the same shape: a file path chosen by the requester (CWE-22, A01) and an address the server fetches that the requester chose (CWE-918, A10). Unlike SQL built from a variable, a path or an address built from a parameter is the normal case in every file utility and HTTP client, so a rule that reported "built from a variable" would drown the report. These rules therefore report only what the file shows to come from outside.

## Decisions

### Only what a remote party sent

Both rules report a call only when the path or address is `input` in the sense of ADR 0019, and only for request sources (`req.query`, `request.args`, `Request.Query`, the page address). The command line and the console (`sys.argv`, `process.argv`, `input()`, `Console.ReadLine`) are not counted: the person who runs a program may open any file it can. Django's own scripts read a path from `sys.argv`, and counting that gave three false findings. A parameter of unknown origin is never reported, so these rules are quiet where the old injection rules were loud. The cost is misses: a handler that passes its parameter to a helper that opens a file is not seen (TD-12).

Both findings are `warning`, with confidence `high` on the hit and `medium` on the rule, `heuristic`.

### `SC-SEC-008`, path traversal

Sinks, per language: Node `fs.*` (read, write, stream, delete, list, stat, open, copy, rename) and Express `res.sendFile` and `res.download`; Python `open`, `send_file`, `FileResponse`, `Path`, `os.remove` and its relatives, `shutil` copy, move, and remove; C# `File.*`, `Directory.*`, `FileStream`, `StreamReader`, `StreamWriter`, `FileInfo`, `DirectoryInfo`. Only the leading path arguments are checked (two for copy, move, and rename), so `fs.writeFile('out', req.body.text)` is not a finding.

Cut down to a file name, a value is harmless: `basename`, `secure_filename`, `get_valid_filename`, `GetFileName` make their argument a constant, wherever they appear in the expression (`path.join(root, path.basename(x))`). `path.join`, `os.path.join`, `Path.Combine`, `Path(...)` pass what they are given through. Express refuses a path that leaves the `{ root }` option of `sendFile` and `download`, so a call that gives `root` is skipped (found in Express's own downloads example).

Not recognised as a defence: resolving a path and checking it starts with the intended folder, an allow-list of names, `send_from_directory`. A call that does these and still takes a request value as an argument is reported; a baseline entry or a `siftcode-ignore` comment records the decision.

### `SC-SEC-009`, server-side request forgery

Sinks: `fetch`, `axios`, `got`, `http.get`/`request`, `superagent`, `needle` (Node); `requests.*`, `httpx.*`, `urlopen` (Python); `HttpClient.Get*Async` and friends, `WebClient.Download*`, `WebRequest.Create` (C#, in files that use `System.Net`). An address that begins with a fixed `scheme://host` and puts the input in the path or query (`"https://api.example.com/users/" + id`) is not reported: that is a different weakness at worst. An address whose host is spliced in, or that is the input whole, is.

Not covered: a session or client object (`s = requests.Session(); s.get(url)`) because the receiver is not a known module, a URL passed through an object (`axios.request({ url })`), and redirects.

## Verification

Tests: `test/unit/request-rules.test.ts` (positives for every language and sink family, negatives for each neutralizer, the `root` option, the command line, fixed hosts, parameters, and data arguments). On real code: pygoat's SSRF lab (one path traversal, one SSRF) and NodeGoat's research page (`needle.get(req.query.url + req.query.symbol)`) are reported and are real. Django, Flask, Werkzeug, Express, serve-static, microblog, WebGoat.NET, dvna, and the Flask vulnerable app report nothing. The first runs had four false findings (three `sys.argv`, one Express `sendFile` with `root`); both causes are fixed and tested. Not measured: recall. The corpus has only a handful of true cases, and the rules by design miss anything that goes through a parameter.
