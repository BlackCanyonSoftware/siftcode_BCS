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

const FROM_REQUEST = 'read from the request or from user input';

describe('SC-SEC-008 a file path is chosen by the requester (US-046, CWE-22)', () => {
  it.each<[string, string, string]>([
    ['fs.readFile', 'a.js', "const fs = require('fs');\nfs.readFile(req.query.file, cb);"],
    [
      'res.sendFile with path.join',
      'a.js',
      "function f(req, res) { res.sendFile(path.join(__dirname, 'public', req.params.name)); }",
    ],
    [
      'a stream on a joined string',
      'a.js',
      "function f(req) { return fs.createReadStream('./uploads/' + req.query.name); }",
    ],
    ['fs.promises', 'a.ts', 'async function f(req) { await fs.promises.unlink(req.body.path); }'],
    ['open()', 'a.py', 'def f():\n    return open(request.args["f"])\n'],
    [
      'open() with a path built from a name',
      'a.py',
      'def f():\n    name = request.form["n"]\n    return open("uploads/" + name)\n',
    ],
    ['send_file', 'a.py', 'def f():\n    return send_file(request.args["p"])\n'],
    ['os.remove', 'a.py', 'import os\ndef f():\n    os.remove(request.args["f"])\n'],
    [
      'shutil.copy, second argument',
      'a.py',
      'import shutil\ndef f():\n    shutil.copy("a.txt", request.form["to"])\n',
    ],
    [
      'File.ReadAllText',
      'a.cs',
      'class C { string M() { return File.ReadAllText(Request.Query["f"]); } }',
    ],
    [
      'Path.Combine with a name from the query string',
      'a.cs',
      'class C { byte[] M() { var n = Request.Query["n"]; return File.ReadAllBytes(Path.Combine(root, n)); } }',
    ],
  ])('is reported: %s', async (_name, path, source) => {
    const [report, ...rest] = await reports('SC-SEC-008', path, source);

    expect(rest).toEqual([]);
    expect(report?.[0]).toBe('high');
    expect(report?.[1]).toContain(FROM_REQUEST);
  });

  it.each<[string, string, string]>([
    ['basename in JavaScript', 'a.js', 'fs.readFile(path.basename(req.query.file), cb);'],
    [
      'basename inside a join',
      'a.js',
      'function f(req, res) { res.sendFile(path.join(root, path.basename(req.params.name))); }',
    ],
    [
      'basename in Python',
      'a.py',
      'def f():\n    return open(os.path.basename(request.args["f"]))\n',
    ],
    [
      'secure_filename',
      'a.py',
      'def f():\n    n = secure_filename(request.form["n"])\n    return open("uploads/" + n)\n',
    ],
    [
      'Path.GetFileName',
      'a.cs',
      'class C { string M() { return File.ReadAllText(Path.GetFileName(Request.Query["f"])); } }',
    ],
    [
      'sendFile with a root, which Express keeps the path inside',
      'a.js',
      'function f(req, res) { res.sendFile(req.params.name, { root: PUBLIC }); }',
    ],
    [
      'a path typed on the command line',
      'a.py',
      'import sys\ndef f():\n    return open(sys.argv[1])\n',
    ],
    ['a path from the command line, in JavaScript', 'a.js', 'fs.readFile(process.argv[2], cb);'],
    ['a constant path', 'a.js', "fs.readFile('config.json', cb);"],
    ['a parameter, whose origin is not shown', 'a.py', 'def f(p):\n    return open(p)\n'],
    ['the data written, not the path', 'a.js', "fs.writeFile('out.txt', req.body.text, cb);"],
    ['window.open in JavaScript', 'a.js', 'function f(req) { window.open(req.query.x); }'],
    ['a bare open() in JavaScript', 'a.js', 'function f(req) { open(req.query.x); }'],
  ])('is not reported: %s', async (_name, path, source) => {
    expect(await reports('SC-SEC-008', path, source)).toEqual([]);
  });
});

describe('SC-SEC-009 a server fetches a URL the requester chose (US-046, CWE-918)', () => {
  it.each<[string, string, string]>([
    ['fetch', 'a.js', 'function f(req) { return fetch(req.query.url); }'],
    ['axios.get', 'a.ts', 'async function f(req) { return axios.get(req.body.target); }'],
    ['http.get', 'a.js', "const http = require('http');\nhttp.get(req.query.u, cb);"],
    [
      'a template that starts with the input',
      'a.js',
      'function f(req) { return fetch(`${req.query.host}/status`); }',
    ],
    [
      'requests.get',
      'a.py',
      'import requests\ndef f():\n    return requests.get(request.args["url"])\n',
    ],
    [
      'urlopen on a name',
      'a.py',
      'import urllib.request\ndef f():\n    u = request.form["u"]\n    return urllib.request.urlopen(u)\n',
    ],
    [
      'HttpClient',
      'a.cs',
      'using System.Net.Http;\nclass C { async Task M(HttpClient c) { await c.GetStringAsync(Request.Query["u"]); } }',
    ],
  ])('is reported: %s', async (_name, path, source) => {
    const [report, ...rest] = await reports('SC-SEC-009', path, source);

    expect(rest).toEqual([]);
    expect(report?.[0]).toBe('high');
    expect(report?.[1]).toContain(FROM_REQUEST);
  });

  it.each<[string, string, string]>([
    [
      'a fixed host with the input in the path',
      'a.js',
      'function f(req) { return fetch("https://api.example.com/users/" + req.params.id); }',
    ],
    [
      'a fixed host in an f-string',
      'a.py',
      'import requests\ndef f():\n    return requests.get(f"https://api.example.com/{request.args[\'q\']}")\n',
    ],
    [
      'an address typed on the console',
      'a.py',
      'import requests\ndef f():\n    return requests.get(input())\n',
    ],
    ['a constant URL', 'a.js', "fetch('https://api.example.com/health');"],
    ['a parameter', 'a.py', 'import requests\ndef f(u):\n    return requests.get(u)\n'],
    [
      'a dictionary lookup, not a request',
      'a.py',
      'def f():\n    return d.get(request.args["k"])\n',
    ],
  ])('is not reported: %s', async (_name, path, source) => {
    expect(await reports('SC-SEC-009', path, source)).toEqual([]);
  });
});
