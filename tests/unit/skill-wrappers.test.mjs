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
const CODEX = path.join(SKILLS, 'release-codex/plugin/skills');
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
  const withDir = (name, body, skip = false) => test(`${shell.name}: ${name}`, { skip }, async () => {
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

  // The fake `codex` is a shell script, which Python can't start on Windows.
  const skip = WINDOWS && 'needs an executable shell script';

  /** Put a fake `codex` on PATH that logs its arguments, one run per line. */
  const fakeCodex = (root, body = '') => {
    const bin = path.join(root, 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'codex'), `#!/usr/bin/env python3
import json, os, sys
with open(os.path.join(${JSON.stringify(root)}, 'calls'), 'a') as f:
    f.write(json.dumps(sys.argv[1:]) + '\\n')
${body}
`, { mode: 0o755 });
    return {
      env: { PATH: `${bin}:${process.env.PATH}`, CODEX_THREAD_ID: 'thread-1' },
      calls: () => fs.readFileSync(path.join(root, 'calls'), 'utf8')
        .trim().split('\n').map((line) => JSON.parse(line)),
    };
  };
  const codexWatch = path.join(CODEX, 'see-what-i-see-watch/scripts/watch');
  const after = ['--after', RECORDS[0].timestamp];

  withDir('Codex watch sends captures to its session', async (dir, root) => {
    const codex = fakeCodex(root);
    const watch = start(shell, codexWatch, ['--directory', dir, ...after], codex.env);
    const deadline = Date.now() + 20_000;
    const queued = () => fs.existsSync(path.join(root, 'calls')) && codex.calls().length > 1;
    while (!queued() && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await run(shell, path.join(CODEX, 'see-what-i-see-stop/scripts/stop'), ['--directory', dir]);
    assert.equal((await watch.done).exitCode, 0);

    const [help, sent, ...more] = codex.calls();
    assert.deepEqual(help, ['queue', '--help']);
    assert.deepEqual(more, []);
    assert.deepEqual(sent.slice(0, 4), ['queue', '--thread', 'thread-1', '--message']);
    const record = JSON.parse(sent[4].split('\n').at(-1));
    assert.equal(record.title, RECORDS[1].title);
    assert.equal(record.screenshot.filename, path.join(dir, 'shot.png'));
  }, skip);

  withDir('Codex watch reports a capture it could not send', async (dir, root) => {
    const codex = fakeCodex(root, "if '--help' not in sys.argv: sys.exit('no such thread')");
    const r = await run(shell, codexWatch, ['--directory', dir, ...after], codex.env);
    assert.match(r.stderr, /could not send the capture to Codex: no such thread/);
    assert.equal(r.exitCode, 1);
    assert.equal(codex.calls().length, 4);
  }, skip);

  withDir('Codex watch resumes at the capture it could not send', async (dir, root) => {
    const more = ['Third', 'Fourth'].map((title, i) => (
      { timestamp: `2026-04-0${i + 3}T12:00:00.000Z`, title }));
    fs.appendFileSync(path.join(dir, 'log.json'),
      more.map((r) => `${JSON.stringify(r)}\n`).join(''));
    // Sending fails for the third capture until the file `fixed` exists.
    const codex = fakeCodex(root,
      "if 'Third' in sys.argv[-1] and not os.path.exists(os.path.join("
      + `${JSON.stringify(root)}, 'fixed')): sys.exit('no such thread')`);
    const failed = await run(shell, codexWatch, ['--directory', dir, ...after], codex.env);
    assert.equal(failed.exitCode, 1);

    // Nothing is running, so a stop mustn't cancel the resume.
    const stop = await run(shell, path.join(CODEX, 'see-what-i-see-stop/scripts/stop'),
      ['--directory', dir]);
    assert.match(stop.stdout, /No watch to stop/);

    fs.writeFileSync(path.join(root, 'fixed'), '');
    const resumed = await run(shell, codexWatch,
      ['--directory', dir, '--resume', '--idle-minutes', '0.02'], codex.env);
    assert.equal(resumed.exitCode, 0);
    assert.deepEqual(resumed.stdout.trim().split('\n').map((line) => JSON.parse(line).title),
      ['Third', 'Fourth']);
  }, skip);

  withDir('Codex watch stops at its idle limit, and can resume', async (dir, root) => {
    const codex = fakeCodex(root);
    // Overrides the wrapper's own limit. About 1 second.
    const idle = ['--directory', dir, '--idle-minutes', '0.02'];
    const r = await run(shell, codexWatch, idle, codex.env);
    assert.match(r.stderr, /Stopping: no captures for 0.02 minutes/);
    assert.equal(r.stdout, '');
    assert.equal(r.exitCode, 0);
    assert.equal(codex.calls().length, 2);
    assert.match(codex.calls()[1][4], /^SeeWhatISee watch reached its idle limit/);

    const stop = await run(shell, path.join(CODEX, 'see-what-i-see-stop/scripts/stop'),
      ['--directory', dir]);
    assert.match(stop.stdout, /No watch to stop/);

    const missed = { timestamp: '2026-04-03T12:00:00.000Z', title: 'Missed' };
    fs.appendFileSync(path.join(dir, 'log.json'), `${JSON.stringify(missed)}\n`);
    const resumed = await run(shell, codexWatch, [...idle, '--resume'], codex.env);
    assert.equal(JSON.parse(resumed.stdout).title, 'Missed');
    assert.equal(resumed.exitCode, 0);
  }, skip);

  withDir('Codex watch fails at once without `codex queue`', async (dir, root) => {
    const codex = fakeCodex(root, "sys.exit('unrecognized subcommand')");
    const r = await run(shell, codexWatch, ['--directory', dir], codex.env);
    assert.match(r.stderr, /Update Codex/);
    assert.equal(r.exitCode, 1);
  }, skip);

  // Root can write to a read-only directory.
  const noReadOnly = WINDOWS || process.getuid() === 0;
  for (const [name, problem] of [
    ['captures', /can't write to the capture directory: .*\n.*sandbox/],
    ['captures/new', /cannot create watch directory: .*\n.*sandbox/],
  ]) {
    withDir(`watch explains that it can't write to ${name}`, async (dir, root) => {
      fs.chmodSync(dir, 0o555);
      try {
        const r = await run(shell, path.join(CLAUDE, 'see-what-i-see-watch/scripts/watch'),
          ['--directory', path.join(root, name)]);
        assert.match(r.stderr, problem);
        assert.equal(r.exitCode, 1);
      } finally {
        fs.chmodSync(dir, 0o755);
      }
    }, noReadOnly && 'needs a read-only directory');
  }

  withDir('Codex watch fails outside Codex', async (dir) => {
    const r = await run(shell, codexWatch, ['--directory', dir], { CODEX_THREAD_ID: '' });
    assert.match(r.stderr, /CODEX_THREAD_ID is not set/);
    assert.equal(r.exitCode, 1);
  });
}
