# ADR 0019: Where a spliced value comes from (SQL, command, and code injection)

- Status: accepted
- Date: 2026-11-19

## Context

`SC-SEC-002` (SQL injection), `SC-SEC-003` (command injection), and `SC-SEC-004` (code built at run time) flagged any string built from a variable that reads like SQL or is run as a command. That is the pattern, not the defect: the defect needs the variable to hold something an attacker chose. On WebGoat.NET the old rules reported 67 sites, and 58 of them built a statement from a `const` table name such as `"[aspnet_Users]"` and passed every value as a parameter. At the same time a finding that names a request value cannot say so, so the reader treats a guess and a certain case alike. The roadmap listed this as TD-12 ("no taint tracking") and as the deferred taint-analysis track.

A data-flow engine across functions and files is a large step and would change what the scan costs. This ADR takes the part that fits the architecture (a file at a time, facts only, no new dependency) and says what it does not do.

## Decisions

### Three answers, from the code of one file

For each value spliced into a built string, `src/rules/security/taint.ts` answers:

- `constant`: a literal, a number, a call that makes a number or a fixed-shape id (`int(x)`, `parseInt(x)`, `Number(x)`, `int.Parse(x)`, `Convert.ToInt32(x)`, `Guid.NewGuid()`), or a name every one of whose values is constant.
- `input`: read from outside: `req.query`, `request.args`/`form`/`json`, `Request.Query`/`Form`, `process.argv`, `sys.argv`, `input()`, `Console.ReadLine()`, `location.search`, and a name given any such value, or something taken out of one (`body['id']`, `form.get('id')`).
- `unknown`: everything else, including a parameter, a field, and the result of a call.

A name is followed through every value it is given in the same function (declarations, assignments, and `+=`), or in the module when the function gives it none (`TABLE = "users"`, `private const string ...`). The answer for a name is the worst of its values, so one branch that reads the request makes the name input. A parameter is `unknown` and hides a module constant of the same name. A name that is built from itself does not loop. `str()`, `.toString()`, `.strip()` and the like return what they were given.

### What the rules do with the answer

The same for all three rules (`SC-SEC-004` asks about the text passed to `eval`, `exec`, `new Function`, and the like).

- All spliced values `constant`: no finding. This removes the 58 false positives above.
- Any `input`: a finding with confidence `high` and a message that says the value is read from the request or from user input. A hit can now carry its own confidence (`RuleHit.confidence`), as it could already carry its own severity.
- Otherwise: the finding as before, confidence `medium`. Nothing that was reported before is reported less when its origin is unknown: on Django 22 findings stayed 22.

### Facts added

`ValueFact.parts` (the source of each spliced expression of a `dynamic-string`), `FileFacts.appends` (`+=` in JavaScript, TypeScript, and Python; C# already records them as named values), and `CodeUnit.parameterNames`. No new dependency, and no change to the CLI, the config, the output formats, or rule IDs.

## What it does not do

Recorded in TD-12:

- No flow between functions or files: a parameter is `unknown` even when every caller passes a request value, and a value returned from a helper is `unknown`.
- A JavaScript object pattern is read (`const { id, name: label } = req.query` gives `id` the value `req.query.id`). A tuple or array assignment (`a, b = f()`, `[a, b] = x`) and a `for` target are not recorded as values, so a name set that way and also given a constant looks constant. A name that is only set that way is `unknown`.
- Sanitizers are limited to numeric casts. Escaping functions and allow-list checks are not recognised, so a value escaped with a library call stays `unknown` (reported as before).
- The input sources are a list of well-known names. An object called `request` that is not a web request is read as one.
- Branches are not told apart: `if (safe) x = "a" else x = input()` is input, which is the safe direction for a security rule.

## Verification

Tests (`test/unit/taint.test.ts`, `facts-parts.test.ts`) cover each source, each constant form, the guess cases, shadowing, and cycles. On real code: WebGoat.NET 67 → 9 findings, the 58 dropped ones read one by one (all `const` names); NodeGoat, dvna, Vulnerable-Flask-App, and pygoat keep every finding, and the five that read a request value (dvna `userSearch` and `ping`, pygoat's command and SQL labs, the Flask app's search) are now `high`, while NodeGoat's one (a Gruntfile building `NODE_ENV=` from a variable) stays a guess; Django, Flask, Express, and Sequelize report the same as before. Not measured: how often a real project's flagged site turns out to be `input`; the corpus is mostly intentionally vulnerable code.
