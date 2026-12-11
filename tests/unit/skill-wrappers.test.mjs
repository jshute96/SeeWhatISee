// Runs the skill wrapper scripts the way an agent does on this platform:
// through bash, and on Windows also from PowerShell, which starts Git
// Bash by its full path as the skill prompts describe. The
// script-*.spec.ts tests cover what the backend does; these check that
// each kind of wrapper reaches it intact.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKILLS = fileURLToPath(new URL('../../skills/', import.meta.url));
const CLAUDE = path.join(SKILLS, 'release-claude/plugin/skills');
const GEMINI = path.join(SKILLS, 'release-gemini/skills');
const WINDOWS = process.platform === 'win32';

// Plain `bash` on Windows can be the WSL one.
const GIT_BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';

const bash = {
  name: 'bash',
  command: WINDOWS ? GIT_BASH : 'bash',
  args: (script, args) => [`${script}.sh`, ...args],
  // Use macOS's own bash 3.2, even if a newer one is installed.
  env: process.platform === 'darwin' ? { PATH: `/bin:${process.env.PATH}` } : {},
};
const quote = (arg) => `'${arg.replaceAll("'", "''")}'`;
const powershell = {
  name: 'PowerShell',
  command: 'powershell.exe',
  args: (script, args) => ['-NoProfile', '-Command',
    `& ${[GIT_BASH, `${script}.sh`, ...args].map(quote).join(' ')}; exit $LASTEXITCODE`],
  env: {},
};

/** Start a wrapper. `done` resolves with its exit code and output. */
function start(shell, script, args, env = {}) {
  const proc = spawn(shell.command, shell.args(script, args), {
    env: { ...process.env, ...shell.env, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
  });
  const result = { stdout: '', stderr: '' };
  for (const name of ['stdout', 'stderr']) {
    proc[name].setEncoding('utf8');
    proc[name].on('data', (text) => { result[name] += text; });
  }
  return {
    done: new Promise((resolve, reject) => {
      proc.on('error', reject);
      proc.on('close', (exitCode) => resolve({ ...result, exitCode }));
    }),
  };
}
const run = (...args) => start(...args).done;

const RECORDS = [
  { timestamp: '2026-04-01T12:00:00.000Z', title: 'A red panda in R&D on /r/aww' },
  {
    timestamp: '2026-04-02T12:00:00.000Z',
    title: 'Party 🎉 日本',
    screenshot: { filename: 'shot.png' },
  },
];

for (const shell of WINDOWS ? [bash, powershell] : [bash]) {
  const withDir = (name, body) => test(`${shell.name}: ${name}`, async () => {
    // A space in the path, as in many Windows user names.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'swis wrappers-'));
    const dir = path.join(root, 'captures');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'shot.png'), 'png');
    fs.writeFileSync(path.join(dir, 'log.json'),
      RECORDS.map((r) => `${JSON.stringify(r)}\n`).join(''));
    try {
      await body(dir, root);
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
    }
  });

  withDir('get-latest prints the newest capture', async (dir) => {
    const r = await run(shell, path.join(CLAUDE, 'see-what-i-see/scripts/get-latest'),
      ['--directory', dir]);
    assert.equal(r.stderr, '');
    assert.equal(r.exitCode, 0);
    const record = JSON.parse(r.stdout);
    assert.equal(record.title, RECORDS[1].title);
    assert.equal(record.screenshot.filename, path.join(dir, 'shot.png'));
  });

  withDir('history passes on arguments with special characters', async (dir) => {
    const script = path.join(CLAUDE, 'see-what-i-see-history/scripts/history');
    for (const search of ['red panda', 'R&D', '/r/aww']) {
      const r = await run(shell, script, ['--search', search, '--directory', dir]);
      assert.equal(r.stderr, '');
      assert.equal(JSON.parse(r.stdout).title, RECORDS[0].title);
    }
  });

  withDir('history passes on the exit code', async (dir) => {
    const script = path.join(CLAUDE, 'see-what-i-see-history/scripts/history');
    const r = await run(shell, script, ['--directory', dir]);
    assert.match(r.stderr, /pass a count/);
    assert.equal(r.exitCode, 2);
  });

  withDir('Gemini copy-last-snapshot copies the files', async (dir, root) => {
    const r = await run(shell, path.join(GEMINI, 'see-what-i-see/scripts/copy-last-snapshot'),
      ['--directory', dir], { TARGET_DIR: path.join(root, 'tmp') });
    assert.equal(r.stderr, '');
    const copied = JSON.parse(r.stdout).screenshot.filename;
    assert.equal(copied, path.join(root, 'tmp', 'SeeWhatISee', 'shot.png'));
    assert.equal(fs.readFileSync(copied, 'utf8'), 'png');
  });

  withDir('stop ends a running watch', async (dir) => {
    const watch = start(shell, path.join(CLAUDE, 'see-what-i-see-watch/scripts/watch'),
      ['--directory', dir]);
    const status = path.join(dir, '.watch-status.json');
    const deadline = Date.now() + 20_000;
    while (!fs.existsSync(status) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    const stop = await run(shell, path.join(CLAUDE, 'see-what-i-see-stop/scripts/stop'),
      ['--directory', dir]);
    assert.match(stop.stdout, /Stopping existing watcher/);
    const r = await watch.done;
    assert.match(r.stdout + r.stderr, /Stopping: stop requested/);
    assert.equal(r.exitCode, 0);
    assert.equal(fs.existsSync(status), false);
  });
}
