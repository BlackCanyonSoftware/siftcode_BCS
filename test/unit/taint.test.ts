import { describe, expect, it } from 'vitest';
import { scan } from '../../src/core/scan.js';
import { onlyRule, useProjects } from '../helpers/project.js';

const projects = useProjects();

/** What `id` reports for one file, as `[confidence, message]` pairs. */
async function reports(id: string, path: string, source: string): Promise<[string, string][]> {
  const folder = await projects.create({ [path]: source });
  const { findings } = await scan(folder, { config: onlyRule(id) });
  return findings.map((finding) => [finding.confidence, finding.message]);
}

const FROM_REQUEST = 'a value read from the request or from user input';

describe('SC-SEC-002 follows where a spliced value comes from (US-045, TD-12)', () => {
  it.each<[string, string, string]>([
    [
      'a variable read from the request',
      'a.py',
      'def f():\n    uid = request.args.get("id")\n    cursor.execute("SELECT * FROM t WHERE id = " + uid)\n',
    ],
    ['a request read inline', 'a.js', 'db.query("SELECT * FROM t WHERE id = " + req.query.id);'],
    ['a template substitution', 'a.js', 'db.query(`SELECT * FROM t WHERE id = ${req.params.id}`);'],
    [
      'an f-string',
      'a.py',
      "def f():\n    cursor.execute(f\"SELECT * FROM t WHERE n = '{request.form['n']}'\")\n",
    ],
    [
      'a value passed through str() and a variable',
      'a.py',
      'def f():\n    a = input()\n    b = str(a)\n    cursor.execute("SELECT * FROM t WHERE n = " + b)\n',
    ],
    [
      'C# from the query string',
      'a.cs',
      'class C { void M() { var id = Request.Query["id"]; new SqlCommand("SELECT * FROM t WHERE id = " + id); } }',
    ],
    [
      'a request value added with +=',
      'a.js',
      'function f() { let x = "a"; x += req.body.x; db.query("SELECT * FROM t WHERE n = " + x); }',
    ],
    [
      'a field taken out of a request body held in a variable',
      'a.py',
      'def f():\n    content = request.get_json()\n    term = content["search"]\n    cursor.execute("SELECT * FROM t WHERE n = \'%s\'" % term)\n',
    ],
    [
      'a name destructured from the request',
      'a.js',
      'function f() { const { id } = req.query; db.query("SELECT * FROM t WHERE id = " + id); }',
    ],
    [
      'a renamed name destructured from a request body held in a variable',
      'a.ts',
      'function f() { const body = req.body; const { id: key } = body; db.query(`SELECT * FROM t WHERE id = ${key}`); }',
    ],
    [
      'a method called on a request body held in a variable',
      'a.js',
      'function f() { const body = req.body; db.query("SELECT * FROM t WHERE id = " + body.id); }',
    ],
    [
      'one branch constant, the other a request',
      'a.py',
      'def f(flag):\n    if flag:\n        v = "1"\n    else:\n        v = request.args["v"]\n    cursor.execute("SELECT * FROM t WHERE n = " + v)\n',
    ],
  ])('is certain when it is read from outside: %s', async (_name, path, source) => {
    const [report, ...rest] = await reports('SC-SEC-002', path, source);

    expect(rest).toEqual([]);
    expect(report?.[0]).toBe('high');
    expect(report?.[1]).toContain(FROM_REQUEST);
  });

  it.each<[string, string, string]>([
    [
      'a number made with int()',
      'a.py',
      'def f(n):\n    cursor.execute("SELECT * FROM t LIMIT " + str(int(n)))\n',
    ],
    [
      'a number read from the request and parsed',
      'a.js',
      'db.query(`SELECT * FROM t LIMIT ${parseInt(req.query.n)}`);',
    ],
    [
      'a module constant',
      'a.py',
      'TABLE = "users"\n\ndef f():\n    cursor.execute(f"SELECT * FROM {TABLE} WHERE 1=1")\n',
    ],
    [
      'a local constant',
      'a.js',
      "function f() { const table = 'users'; db.query(`SELECT * FROM ${table}`); }",
    ],
    [
      'constants through names',
      'a.py',
      'def f():\n    a = "x"\n    b = a\n    cursor.execute("SELECT * FROM t WHERE n = " + b + " AND m = " + str(3))\n',
    ],
    [
      'C# with int.Parse',
      'a.cs',
      'class C { void M(string s) { new SqlCommand($"SELECT * FROM t WHERE id = {int.Parse(s)}"); } }',
    ],
    [
      'a statement kept in a variable',
      'a.py',
      'def f():\n    n = 5\n    sql = "SELECT * FROM t WHERE id = %s" % n\n    cursor.execute(sql)\n',
    ],
    [
      'a Python tuple of constants',
      'a.py',
      'def f():\n    cursor.execute("SELECT * FROM t WHERE a = %s AND b = %s" % (1, int(x)))\n',
    ],
  ])('says nothing when every spliced value is constant: %s', async (_name, path, source) => {
    expect(await reports('SC-SEC-002', path, source)).toEqual([]);
  });

  it.each<[string, string, string]>([
    [
      'a parameter',
      'a.py',
      'def f(uid):\n    cursor.execute("SELECT * FROM t WHERE id = " + uid)\n',
    ],
    [
      'a parameter that has the name of a module constant',
      'a.py',
      'TABLE = "users"\n\ndef f(TABLE):\n    cursor.execute("SELECT * FROM " + TABLE)\n',
    ],
    [
      'a destructured parameter',
      'a.js',
      'function f({ id }) { db.query("SELECT * FROM t WHERE id = " + id); }',
    ],
    [
      'the result of a call',
      'a.js',
      'function f() { db.query("SELECT * FROM t WHERE id = " + lookup()); }',
    ],
    [
      'a name destructured from something unknown',
      'a.js',
      'function f(options) { const { id } = options; db.query("SELECT * FROM t WHERE id = " + id); }',
    ],
    ['a field', 'a.js', 'class A { f() { db.query("SELECT * FROM t WHERE id = " + this.id); } }'],
    [
      'a constant next to a value of unknown origin',
      'a.py',
      'def f(x):\n    cursor.execute("SELECT * FROM t WHERE a = " + str(3) + " AND b = " + x)\n',
    ],
    [
      'a name that is added to with an unknown value',
      'a.py',
      'def f(x):\n    v = "a"\n    v += x\n    cursor.execute("SELECT * FROM t WHERE a = " + v)\n',
    ],
  ])(
    'keeps the finding, as a guess, when the origin is not shown: %s',
    async (_name, path, source) => {
      const [report, ...rest] = await reports('SC-SEC-002', path, source);

      expect(rest).toEqual([]);
      expect(report?.[0]).toBe('medium');
      expect(report?.[1]).toContain('built from a variable');
    },
  );

  it('does not loop on a name that is built from itself', async () => {
    const source =
      'def f():\n    x = "a"\n    x = x + "b"\n    cursor.execute("SELECT * FROM t WHERE a = " + x)\n';

    expect(await reports('SC-SEC-002', 'a.py', source)).toEqual([]);
  });
});

describe('SC-SEC-003 follows where a command comes from (US-045, TD-12)', () => {
  it.each<[string, string, string]>([
    [
      'Python, a request argument',
      'a.py',
      'import os\ndef f():\n    os.system("ls " + request.args["d"])\n',
    ],
    [
      'JavaScript, a command-line argument',
      'a.js',
      "const { exec } = require('child_process');\nexec('ls ' + process.argv[2]);",
    ],
    [
      'JavaScript, a name read from the request',
      'a.js',
      "const { exec } = require('child_process');\nfunction f() { const c = req.query.cmd; exec(c); }",
    ],
    [
      'C#, the console',
      'a.cs',
      'using System.Diagnostics;\nclass C { void M() { var d = Console.ReadLine(); Process.Start("ls", $"-l {d}"); } }',
    ],
  ])('is certain when it is read from outside: %s', async (_name, path, source) => {
    const [report, ...rest] = await reports('SC-SEC-003', path, source);

    expect(rest).toEqual([]);
    expect(report?.[0]).toBe('high');
    expect(report?.[1]).toContain(FROM_REQUEST);
  });

  it.each<[string, string, string]>([
    [
      'a name given a constant',
      'a.py',
      'import os\ndef f():\n    cmd = "ls -l"\n    os.system(cmd)\n',
    ],
    [
      'a constant and a number',
      'a.js',
      "const { exec } = require('child_process');\nfunction f(n) { exec('sleep ' + Number(n)); }",
    ],
    [
      'a module constant in a template',
      'a.js',
      "const { exec } = require('child_process');\nconst DIR = '/tmp';\nfunction f() { exec(`ls ${DIR}`); }",
    ],
    [
      'C# with a constant argument',
      'a.cs',
      'using System.Diagnostics;\nclass C { void M() { var d = "-l"; Process.Start("ls", $"{d} /tmp"); } }',
    ],
    [
      'ProcessStartInfo with a constant',
      'a.cs',
      'using System.Diagnostics;\nclass C { void M() { var a = $"-n {5}"; var i = new ProcessStartInfo { Arguments = a }; } }',
    ],
  ])('says nothing when every part is constant: %s', async (_name, path, source) => {
    expect(await reports('SC-SEC-003', path, source)).toEqual([]);
  });

  it('keeps the finding, as a guess, for a parameter', async () => {
    const [report, ...rest] = await reports(
      'SC-SEC-003',
      'a.py',
      'import os\ndef f(d):\n    os.system("ls " + d)\n',
    );

    expect(rest).toEqual([]);
    expect(report).toEqual(['medium', 'os.system() runs a command that is built from a variable.']);
  });
});

describe('SC-SEC-004 follows where the code comes from (US-045, TD-12)', () => {
  it.each<[string, string, string]>([
    ['JavaScript, a request body', 'a.js', 'function f() { eval(req.body.code); }'],
    [
      'Python, a name read from the request',
      'a.py',
      'def f():\n    c = request.args["c"]\n    eval(c)\n',
    ],
    ['a function body from the command line', 'a.js', 'const f = new Function(process.argv[2]);'],
  ])('is certain when it is read from outside: %s', async (_name, path, source) => {
    const [report, ...rest] = await reports('SC-SEC-004', path, source);

    expect(rest).toEqual([]);
    expect(report?.[0]).toBe('high');
    expect(report?.[1]).toContain('read from the request or from user input');
  });

  it('says nothing about code held in a name that is only ever given a constant', async () => {
    expect(await reports('SC-SEC-004', 'a.py', 'def f():\n    c = "1 + 1"\n    eval(c)\n')).toEqual(
      [],
    );
  });

  it('keeps the finding, as a guess, for a parameter', async () => {
    expect(await reports('SC-SEC-004', 'a.py', 'def f(c):\n    eval(c)\n')).toEqual([
      ['medium', 'eval() runs code that is built at run time.'],
    ]);
  });
});
