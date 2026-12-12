// Unit tests for resolveSourceDir — the source-dir resolution that
// mirrors SeeWhatISee.py.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

import { resolveSourceDir } from '../dist/server.js';

const tmpDirs = [];

function tmpdir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swis-mcp-resolve-'));
  tmpDirs.push(dir);
  return dir;
}

after(() => {
  for (const dir of tmpDirs) fs.rmSync(dir, { recursive: true, force: true });
});

test('explicit --directory beats everything', () => {
  const home = tmpdir();
  const cwd = tmpdir();
  fs.writeFileSync(path.join(home, '.SeeWhatISee'), 'directory=/from/home\n');
  fs.writeFileSync(path.join(cwd, '.SeeWhatISee'), 'directory=/from/cwd\n');
  assert.equal(
    resolveSourceDir({ explicitDir: '/explicit', homeDir: home, cwd }),
    '/explicit',
  );
});

test('cwd .SeeWhatISee beats home .SeeWhatISee', () => {
  const home = tmpdir();
  const cwd = tmpdir();
  fs.writeFileSync(path.join(home, '.SeeWhatISee'), 'directory=/from/home\n');
  fs.writeFileSync(path.join(cwd, '.SeeWhatISee'), 'directory=/from/cwd\n');
  assert.equal(resolveSourceDir({ homeDir: home, cwd }), '/from/cwd');
});

test('home .SeeWhatISee used when cwd has none', () => {
  const home = tmpdir();
  const cwd = tmpdir();
  fs.writeFileSync(path.join(home, '.SeeWhatISee'), 'directory=/from/home\n');
  assert.equal(resolveSourceDir({ homeDir: home, cwd }), '/from/home');
});

test('default falls back to $HOME/Downloads/SeeWhatISee', () => {
  const home = tmpdir();
  const cwd = tmpdir();
  assert.equal(
    resolveSourceDir({ homeDir: home, cwd }),
    path.join(home, 'Downloads', 'SeeWhatISee'),
  );
});

test('comments and blank lines are skipped', () => {
  const home = tmpdir();
  const cwd = tmpdir();
  fs.writeFileSync(
    path.join(cwd, '.SeeWhatISee'),
    '# a comment\n\n  # indented comment\ndirectory=/configured\n',
  );
  assert.equal(resolveSourceDir({ homeDir: home, cwd }), '/configured');
});

test('quoted directory values are unquoted', () => {
  const home = tmpdir();
  const cwd = tmpdir();
  fs.writeFileSync(path.join(cwd, '.SeeWhatISee'), 'directory="/with spaces"\n');
  assert.equal(resolveSourceDir({ homeDir: home, cwd }), '/with spaces');
});

test('unknown config key throws', () => {
  const home = tmpdir();
  const cwd = tmpdir();
  fs.writeFileSync(path.join(cwd, '.SeeWhatISee'), 'frobnicate=yes\n');
  assert.throws(() => resolveSourceDir({ homeDir: home, cwd }), /Unrecognized option/);
});

test('$HOME is used, except on Windows', () => {
  const { HOME, SNAP_REAL_HOME } = process.env;
  const home = tmpdir();
  try {
    process.env.HOME = home;
    delete process.env.SNAP_REAL_HOME;
    const expected = process.platform === 'win32' ? os.homedir() : home;
    assert.equal(
      resolveSourceDir({ cwd: tmpdir() }),
      path.join(expected, 'Downloads', 'SeeWhatISee'),
    );
  } finally {
    for (const [name, value] of Object.entries({ HOME, SNAP_REAL_HOME })) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});
