import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { SCRIPT, scriptCommand } from '../fixtures/run-script';

// --get-latest is the
// implicit default but pass it explicitly for clarity.
function run(
  args: string[], opts?: { cwd?: string },
): { stdout: string; stderr: string; exitCode: number } {
  const result = spawnSync(...scriptCommand(SCRIPT, ['--get-latest', ...args]), {
    timeout: 5_000,
    encoding: 'utf8',
    cwd: opts?.cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    stdout: (result.stdout as string) ?? '',
    stderr: (result.stderr as string) ?? '',
    exitCode: result.status ?? 1,
  };
}

let tmpDir: string;

test.beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swis-getlatest-'));
});

test.afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

function writeLog(dir: string, records: Record<string, unknown>[]) {
  const ndjson = records.map((r) => JSON.stringify(r)).join('\n') + '\n';
  fs.writeFileSync(path.join(dir, 'log.json'), ndjson);
}

test.describe('SeeWhatISee.py --get-latest', () => {
  test('prints JSON with absolute screenshot path', () => {
    writeLog(tmpDir, [{
      timestamp: '2026-04-09T12:00:00.001Z',
      screenshot: { filename: 'screenshot-20260409-120000-001.png', hasHighlights: true },
      url: 'http://example.com/page1',
    }]);

    const r = run(['--directory', tmpDir]);
    expect(r.exitCode).toBe(0);

    const parsed = JSON.parse(r.stdout.trim());
    expect(parsed.screenshot.filename).toBe(path.join(tmpDir, 'screenshot-20260409-120000-001.png'));
    // The nested `hasHighlights` flag passes through the rewrite untouched.
    expect(parsed.screenshot.hasHighlights).toBe(true);
    expect(parsed.timestamp).toBe('2026-04-09T12:00:00.001Z');
    expect(parsed.url).toBe('http://example.com/page1');
  });

  test('prints JSON with absolute contents path', () => {
    writeLog(tmpDir, [{
      timestamp: '2026-04-09T12:00:00.000Z',
      contents: { filename: 'contents-20260409-120000-000.html' },
      url: 'http://example.com/page0',
    }]);

    const r = run(['--directory', tmpDir]);
    expect(r.exitCode).toBe(0);

    const parsed = JSON.parse(r.stdout.trim());
    expect(parsed.contents.filename).toBe(path.join(tmpDir, 'contents-20260409-120000-000.html'));
  });

  test('absolutizes both screenshot and contents', () => {
    writeLog(tmpDir, [{
      timestamp: '2026-04-09T12:00:00.000Z',
      screenshot: { filename: 'screenshot-20260409-120000-000.png' },
      contents: { filename: 'contents-20260409-120000-000.html', isEdited: true },
      url: 'http://example.com/page0',
    }]);

    const r = run(['--directory', tmpDir]);
    expect(r.exitCode).toBe(0);

    const parsed = JSON.parse(r.stdout.trim());
    expect(parsed.screenshot.filename).toBe(path.join(tmpDir, 'screenshot-20260409-120000-000.png'));
    expect(parsed.contents.filename).toBe(path.join(tmpDir, 'contents-20260409-120000-000.html'));
    // The nested `isEdited` flag passes through the rewrite untouched.
    expect(parsed.contents.isEdited).toBe(true);
  });

  test('does not double-absolutize already-absolute paths', () => {
    // `resolve` adds the drive that an absolute path has on Windows.
    const filename = path.resolve('/already/absolute/screenshot.png');
    writeLog(tmpDir, [{
      timestamp: '2026-04-09T12:00:00.000Z',
      screenshot: { filename },
      url: 'http://example.com/page0',
    }]);

    const r = run(['--directory', tmpDir]);
    expect(r.exitCode).toBe(0);

    const parsed = JSON.parse(r.stdout.trim());
    expect(parsed.screenshot.filename).toBe(filename);
  });

  test('returns the last record when log has multiple entries', () => {
    writeLog(tmpDir, [
      {
        timestamp: '2026-04-09T12:00:00.000Z',
        screenshot: { filename: 'screenshot-20260409-120000-000.png' },
        url: 'http://example.com/page0',
      },
      {
        timestamp: '2026-04-09T12:00:00.001Z',
        screenshot: { filename: 'screenshot-20260409-120000-001.png' },
        url: 'http://example.com/page1',
      },
    ]);

    const r = run(['--directory', tmpDir]);
    expect(r.exitCode).toBe(0);

    const parsed = JSON.parse(r.stdout.trim());
    expect(parsed.screenshot.filename).toBe(path.join(tmpDir, 'screenshot-20260409-120000-001.png'));
    expect(parsed.timestamp).toBe('2026-04-09T12:00:00.001Z');
  });

  test('writes UTF-8 whatever the default output encoding is', () => {
    // Windows pipes default to a code page with no emoji or Japanese.
    const title = 'Party 🎉 日本';
    writeLog(tmpDir, [{ timestamp: '2026-04-09T12:00:00.000Z', title }]);
    const r = spawnSync(...scriptCommand(SCRIPT, ['--directory', tmpDir]), {
      encoding: 'utf8',
      env: { ...process.env, PYTHONIOENCODING: 'cp1252' },
    });
    expect(r.stderr).toBe('');
    expect(JSON.parse(r.stdout).title).toBe(title);
  });

  test('reads a .SeeWhatISee file that starts with a byte order mark', () => {
    // Some Windows editors add one.
    writeLog(tmpDir, [{ timestamp: '2026-04-09T12:00:00.000Z' }]);
    const cwd = path.join(tmpDir, 'project');
    fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(cwd, '.SeeWhatISee'), `\ufeffdirectory=${tmpDir}\n`);
    const r = run([], { cwd });
    expect(r.stderr).toBe('');
    expect(r.exitCode).toBe(0);
  });

  test('a missing capture directory is an error that mentions a sandbox', () => {
    const missing = path.join(tmpDir, 'missing');
    for (const action of ['--get-latest', '--all', '--limit=3']) {
      const { status, stdout, stderr } = spawnSync(
        ...scriptCommand(SCRIPT, [action, '--directory', missing]),
        { timeout: 5_000, encoding: 'utf8' });
      expect(status, action).toBe(1);
      expect(stdout, action).toBe('');
      expect(stderr, action).toContain(`${missing} not found`);
      expect(stderr, action).toContain('ran in a sandbox');
    }
  });

  test('errors when log.json does not exist', () => {
    const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swis-empty-'));
    const r = run(['--directory', emptyDir]);
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toContain('not found');
    fs.rmSync(emptyDir, { recursive: true, force: true });
  });

  test('errors when log.json is empty (cleared history)', () => {
    // A user who truncates log.json leaves a zero-byte file behind.
    // get-latest should treat that the same as "no captures yet"
    // rather than silently emitting empty output.
    fs.writeFileSync(path.join(tmpDir, 'log.json'), '');
    const r = run(['--directory', tmpDir]);
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toContain('empty');
    expect(r.stdout).toBe('');
  });

  test('resolves directory from .SeeWhatISee config', () => {
    writeLog(tmpDir, [{
      timestamp: '2026-04-09T12:00:00.001Z',
      screenshot: { filename: 'screenshot-20260409-120000-001.png' },
      url: 'http://example.com/page1',
    }]);

    const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swis-cfg-'));
    fs.writeFileSync(path.join(cfgDir, '.SeeWhatISee'), `directory=${tmpDir}\n`);

    const r = run([], { cwd: cfgDir });
    expect(r.exitCode).toBe(0);

    const parsed = JSON.parse(r.stdout.trim());
    expect(parsed.screenshot.filename).toBe(path.join(tmpDir, 'screenshot-20260409-120000-001.png'));
    fs.rmSync(cfgDir, { recursive: true, force: true });
  });
});
