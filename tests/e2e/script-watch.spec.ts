import { test as base, expect } from '@playwright/test';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { NO_FILE_MODES, SCRIPT, WINDOWS, jsonPath, scriptCommand } from '../fixtures/run-script';

// The Claude /see-what-i-see-watch wrapper is a thin
// `exec SeeWhatISee.py --watch --loop "$@"` script. These tests inline
// just the --watch action so they exercise the unified backend
// directly; --loop is added per test. The single exception is --help,
// which doesn't combine with an action, so we drop the prefix in that
// one test below.
const WATCH_PREFIX = ['--watch'];

// These tests are standalone — they create a temp directory with a fake
// log.json file and simulate captures by appending to it, then verify
// the watch action reacts correctly. No extension or browser needed.
const test = base;

// ---- Helpers ---------------------------------------------------------------

/**
 * Why a test is skipped on Windows, where killing a process gives it no
 * chance to clean up and the script can't signal another one. The
 * "without signals" tests cover what happens there instead.
 */
const NEEDS_SIGNALS = 'needs Unix signals';

/** Start a watch invocation and collect its combined stdout+stderr. */
function startWatch(args: string[], opts?: { cwd?: string }): {
  proc: ChildProcess;
  output: () => string;
  kill: () => void;
} {
  const proc = spawn(...scriptCommand(SCRIPT, [...WATCH_PREFIX, ...args]), {
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: opts?.cwd,
  });
  const chunks: Buffer[] = [];
  proc.stdout!.on('data', (d: Buffer) => chunks.push(d));
  proc.stderr!.on('data', (d: Buffer) => chunks.push(d));
  return {
    proc,
    output: () => Buffer.concat(chunks).toString('utf8'),
    kill: () => {
      try {
        // Kill the process group so inotifywait (child) also dies.
        process.kill(-proc.pid!, 'SIGTERM');
      } catch {
        try { proc.kill('SIGTERM'); } catch { /* already dead */ }
      }
    },
  };
}

/** Wait for the process to exit. Returns exit code, or null on timeout. */
function waitForExit(proc: ChildProcess, timeoutMs = 5_000): Promise<number | null> {
  return new Promise((resolve) => {
    if (proc.exitCode !== null) { resolve(proc.exitCode); return; }
    const timer = setTimeout(() => resolve(null), timeoutMs);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

/**
 * Poll `getOutput()` until the output contains at least `count`
 * occurrences of `pattern`. Rejects on timeout.
 */
function waitForPattern(
  getOutput: () => string,
  pattern: string,
  count: number,
  timeoutMs = 10_000,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(
        `timed out waiting for ${count}x "${pattern}" in output:\n${getOutput()}`,
      )),
      timeoutMs,
    );
    const interval = setInterval(() => {
      const n = getOutput().split(pattern).length - 1;
      if (n >= count) {
        clearInterval(interval);
        clearTimeout(timer);
        resolve();
      }
    }, 100);
  });
}

/** Run a script synchronously. */
function runScript(
  script: string, args: string[], opts?: { cwd?: string; env?: Record<string, string> },
): { stdout: string; stderr: string; exitCode: number } {
  const result = spawnSync(...scriptCommand(script, args), {
    timeout: 5_000,
    encoding: 'utf8',
    cwd: opts?.cwd,
    env: { ...process.env, ...opts?.env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    stdout: (result.stdout as string) ?? '',
    stderr: (result.stderr as string) ?? '',
    exitCode: result.status ?? 1,
  };
}

/** Run a short-lived watch invocation (e.g. for `--after` catch-up). */
function runWatch(args: string[], opts?: { cwd?: string }): { stdout: string; stderr: string; exitCode: number } {
  return runScript(SCRIPT, [...WATCH_PREFIX, ...args], opts);
}

/** Run a non-watch action — `--stop`, `--help`, etc. — without the watch prefix. */
function runAction(args: string[], opts?: { cwd?: string }): { stdout: string; stderr: string; exitCode: number } {
  return runScript(SCRIPT, args, opts);
}

/** The JSON records in a run's stdout, ignoring any status lines. */
function emittedRecords(out: string): Array<{
  timestamp: string;
  screenshot: { filename: string };
}> {
  return out.split('\n')
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line));
}

/** Build a fake capture record. */
function fakeRecord(index: number): { json: string; timestamp: string; screenshot: string } {
  const ms = String(index).padStart(3, '0');
  const screenshot = `screenshot-20260409-120000-${ms}.png`;
  const timestamp = `2026-04-09T12:00:00.${ms}Z`;
  const record = {
    timestamp,
    screenshot: { filename: screenshot },
    url: `http://example.com/page${index}`,
  };
  return { json: JSON.stringify(record), timestamp, screenshot };
}

/**
 * Simulate a capture by appending to log.json. The extension now only
 * writes log.json (no separate latest.json). Returns the synthetic
 * record so callers can assert on either `timestamp` (the `--after`
 * key) or `screenshot` (the content filename, useful for spotting the
 * record in output).
 */
function simulateCapture(dir: string, index: number): {
  timestamp: string;
  screenshot: string;
} {
  const { json, timestamp, screenshot } = fakeRecord(index);
  fs.appendFileSync(path.join(dir, 'log.json'), json + '\n');
  return { timestamp, screenshot };
}

/**
 * Simulate a capture that reuses an earlier record's timestamp — a log
 * the extension wouldn't write (`uniqueTimestamp` in
 * `src/capture/log-store.ts` keeps them unique), used to pin how the
 * cursor degrades against one that repeats a timestamp anyway.
 */
function simulateCaptureSharingTimestamp(
  dir: string, index: number, timestamp: string,
): { timestamp: string; screenshot: string } {
  const { json, screenshot } = fakeRecord(index);
  const record = { ...JSON.parse(json), timestamp };
  fs.appendFileSync(path.join(dir, 'log.json'), JSON.stringify(record) + '\n');
  return { timestamp, screenshot };
}

/**
 * Simulate a capture that also has a `selection` artifact. Writes the
 * selection file with the provided contents and appends a log.json
 * record that references it. Used to exercise the `--print_selection`
 * mode of watch.sh.
 */
function simulateCaptureWithSelection(
  dir: string, index: number, selectionBody: string,
): { timestamp: string; screenshot: string; selection: string } {
  const ms = String(index).padStart(3, '0');
  const screenshot = `screenshot-20260409-120000-${ms}.png`;
  const selection = `selection-20260409-120000-${ms}.html`;
  const timestamp = `2026-04-09T12:00:00.${ms}Z`;
  fs.writeFileSync(path.join(dir, selection), selectionBody);
  const record = {
    timestamp,
    screenshot: { filename: screenshot },
    selection: { filename: selection },
    url: `http://example.com/page${index}`,
  };
  fs.appendFileSync(path.join(dir, 'log.json'), JSON.stringify(record) + '\n');
  return { timestamp, screenshot, selection };
}

/**
 * Simulate a capture saved with the Capture page's Pause armed — the
 * record carries `skipInWatcher`, which watchers pass over.
 */
function simulatePausedCapture(dir: string, index: number): {
  timestamp: string;
  screenshot: string;
} {
  const { json, timestamp, screenshot } = fakeRecord(index);
  const record = { ...JSON.parse(json), skipInWatcher: true };
  fs.appendFileSync(path.join(dir, 'log.json'), JSON.stringify(record) + '\n');
  return { timestamp, screenshot };
}

// ---- Temp dir management ---------------------------------------------------

let tmpDir: string;

test.beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swis-watch-'));
  // Seed with an initial capture so the directory + file exist.
  const { json } = fakeRecord(0);
  fs.writeFileSync(path.join(tmpDir, 'log.json'), json + '\n');
});

test.afterEach(() => {
  // Kill any watcher left behind.
  spawnSync(...scriptCommand(SCRIPT, ['--stop', '--directory', tmpDir]), { timeout: 3000 });
  fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 });
});

// ---- Functional tests ------------------------------------------------------

test.describe('SeeWhatISee.py --watch', () => {
  // These tests have >1s waits between simulated captures (filesystem
  // mtime granularity), so total time can add up.
  test.setTimeout(30_000);
  test('--help prints usage and exits 0', () => {
    const r = runAction(['--help']);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain('Usage:');
    expect(r.stdout).toContain('--directory');
    expect(r.stdout).toContain('--loop');
    expect(r.stdout).toContain('--after');
    expect(r.stdout).toContain('--stop');
    expect(r.stdout).toContain('--print_selection');
  });

  test('creates the watch directory if it does not exist', async () => {
    // watch.sh is meant to be runnable before the first capture
    // (e.g. `/see-what-i-see-watch` fired ahead of the first screenshot),
    // so a missing directory should be auto-created rather than an error.
    const parentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swis-parent-'));
    const freshDir = path.join(parentDir, 'SeeWhatISee');
    expect(fs.existsSync(freshDir)).toBe(false);

    const watch = startWatch(['--directory', freshDir]);
    await new Promise((r) => setTimeout(r, 500));
    expect(fs.existsSync(freshDir)).toBe(true);

    watch.kill();
    await waitForExit(watch.proc, 3_000);
    fs.rmSync(parentDir, { recursive: true, force: true });
  });

  test('errors when watch directory cannot be created', () => {
    // Nothing can be created under a file.
    const r = runWatch(['--directory', path.join(tmpDir, 'log.json', 'path')]);
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toContain('cannot create watch directory');
  });

  test('once mode: works when log.json does not exist yet', async () => {
    // Simulate the "watch started before any capture" flow: wipe the
    // seed log.json created by beforeEach so the watcher starts with
    // only a directory, no file.
    fs.rmSync(path.join(tmpDir, 'log.json'));
    expect(fs.existsSync(path.join(tmpDir, 'log.json'))).toBe(false);

    const watch = startWatch(['--directory', tmpDir]);
    // Give it a moment to settle into the poll loop with no file.
    await new Promise((r) => setTimeout(r, 800));
    expect(watch.proc.exitCode).toBeNull();
    expect(watch.output()).toBe('');

    // The first capture writes log.json for the first time; watcher
    // should pick it up and exit 0 in once-mode.
    const { screenshot } = simulateCapture(tmpDir, 1);
    const exitCode = await waitForExit(watch.proc, 5_000);
    expect(exitCode).toBe(0);
    expect(watch.output()).toContain(jsonPath(tmpDir, screenshot));
  });

  test('loop mode: works when log.json does not exist yet', async () => {
    fs.rmSync(path.join(tmpDir, 'log.json'));

    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 800));
    expect(watch.proc.exitCode).toBeNull();
    expect(watch.output()).toBe('');

    // Two captures in sequence — loop should emit both.
    const { screenshot: s1 } = simulateCapture(tmpDir, 1);
    await waitForPattern(watch.output, jsonPath(tmpDir, s1), 1, 5_000);

    await new Promise((r) => setTimeout(r, 1200));
    const { screenshot: s2 } = simulateCapture(tmpDir, 2);
    await waitForPattern(watch.output, jsonPath(tmpDir, s2), 1, 5_000);

    watch.kill();
  });

  test('once mode: keeps watching when log.json is removed mid-run; next capture wins', async () => {
    // Users can delete ~/Downloads/SeeWhatISee/log.json by hand (or rm
    // the whole directory) while the watcher is running. The rm is not
    // a "new capture" — emit() should skip, the watcher should stay
    // up, and the next real capture should be what exits once-mode.
    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    fs.rmSync(path.join(tmpDir, 'log.json'));
    await new Promise((r) => setTimeout(r, 1500));
    expect(watch.proc.exitCode).toBeNull();
    expect(watch.output()).toBe('');

    const { screenshot } = simulateCapture(tmpDir, 1);
    const exitCode = await waitForExit(watch.proc, 5_000);
    expect(exitCode).toBe(0);
    expect(watch.output()).toContain(jsonPath(tmpDir, screenshot));
  });

  test('loop mode: keeps watching when log.json is removed mid-run', async () => {
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    fs.rmSync(path.join(tmpDir, 'log.json'));
    await new Promise((r) => setTimeout(r, 1500));
    expect(watch.proc.exitCode).toBeNull();
    expect(watch.output()).toBe('');

    // First capture after rm: file is recreated.
    const { screenshot: s1 } = simulateCapture(tmpDir, 1);
    await waitForPattern(watch.output, jsonPath(tmpDir, s1), 1, 5_000);

    // Second capture: loop still running.
    await new Promise((r) => setTimeout(r, 1200));
    const { screenshot: s2 } = simulateCapture(tmpDir, 2);
    await waitForPattern(watch.output, jsonPath(tmpDir, s2), 1, 5_000);

    watch.kill();
  });

  test('once mode: emits on the next log.json append and exits', async () => {
    const watch = startWatch(['--directory', tmpDir]);
    // Wait >1s so the simulated capture's mtime is strictly greater
    // than the seed file's (filesystem mtime granularity is 1 second).
    await new Promise((r) => setTimeout(r, 1200));

    // Simulate a capture — append to log.json.
    const { screenshot } = simulateCapture(tmpDir, 1);

    const exitCode = await waitForExit(watch.proc, 5_000);
    expect(exitCode).toBe(0);

    const out = watch.output();
    expect(out).toContain(jsonPath(tmpDir, screenshot));
  });

  test('once mode: output contains absolute paths', async () => {
    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    simulateCapture(tmpDir, 1);
    const exitCode = await waitForExit(watch.proc, 5_000);
    expect(exitCode).toBe(0);

    const parsed = JSON.parse(watch.output().trim());
    expect(parsed.screenshot.filename).toBe(path.join(tmpDir, fakeRecord(1).screenshot));
  });

  test('loop mode: emits on 3 captures', async () => {
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    // Wait >1s so the first simulated capture has a strictly newer mtime.
    await new Promise((r) => setTimeout(r, 1200));

    const screenshots: string[] = [];
    for (let i = 1; i <= 3; i++) {
      screenshots.push(simulateCapture(tmpDir, i).screenshot);
      // Small gap so the mtime definitely advances (filesystem mtime
      // granularity is typically 1s; we write each capture to a temp
      // file then rename, and our emit() deduplicates on mtime).
      await new Promise((r) => setTimeout(r, 1100));
    }

    // Wait for all 3 screenshots to appear in the output.
    await waitForPattern(watch.output, screenshots[2], 1, 10_000);

    watch.kill();
    const out = watch.output();

    for (const fn of screenshots) {
      expect(out).toContain(jsonPath(tmpDir, fn));
    }
  });

  test('loop mode: emits every record of a burst landing between polls', async () => {
    // Shift-clicking Capture writes several records well inside one
    // poll interval, and the extension rewrites log.json whole each
    // time, so a poll sees a file that grew by more than one record.
    // Emitting only the newest one silently drops the rest.
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    const screenshots: string[] = [];
    for (let i = 1; i <= 4; i++) {
      screenshots.push(simulateCapture(tmpDir, i).screenshot);
    }

    await waitForPattern(watch.output, screenshots[3], 1, 10_000);
    watch.kill();

    const out = watch.output();
    for (const fn of screenshots) {
      expect(out).toContain(jsonPath(tmpDir, fn));
    }
  });

  test('loop mode: emits a burst delivered by a whole-file rewrite', async () => {
    // The same burst, but written the way the extension writes it:
    // log.json replaced wholesale rather than appended to.
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    const seed = fakeRecord(0).json;
    const added = [1, 2, 3].map((i) => fakeRecord(i));
    fs.writeFileSync(
      path.join(tmpDir, 'log.json'),
      [seed, ...added.map((r) => r.json)].join('\n') + '\n',
    );

    await waitForPattern(watch.output, added[2].screenshot, 1, 10_000);
    watch.kill();

    const out = watch.output();
    expect(out).not.toContain(fakeRecord(0).screenshot);
    for (const { screenshot } of added) {
      expect(out).toContain(jsonPath(tmpDir, screenshot));
    }
  });

  test('loop mode: a poll catching a truncated line still gets the burst behind it', async () => {
    // A rewrite read mid-flight ends in a partial line, which is
    // emitted raw but must not become the cursor: by the next poll it
    // is complete and no longer matches itself, and a cursor that
    // can't be found skips the whole burst behind it.
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    const added = [1, 2, 3].map((i) => fakeRecord(i));
    const logPath = path.join(tmpDir, 'log.json');
    const seed = fakeRecord(0).json;
    fs.writeFileSync(logPath, seed + '\n' + added[0].json.slice(0, 40));
    await new Promise((r) => setTimeout(r, 900));

    fs.writeFileSync(logPath, [seed, ...added.map((r) => r.json)].join('\n') + '\n');
    await waitForPattern(watch.output, added[2].screenshot, 1, 10_000);
    watch.kill();

    const out = watch.output();
    for (const { screenshot } of added) {
      expect(out).toContain(jsonPath(tmpDir, screenshot));
    }
  });

  test('once mode: a burst emits the oldest unseen record', async () => {
    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    // One write, so both records are guaranteed to reach the watcher in
    // the same poll — otherwise the poll could land between them and
    // the test would pass under newest-only behavior too.
    const added = [1, 2].map((i) => fakeRecord(i));
    fs.writeFileSync(
      path.join(tmpDir, 'log.json'),
      [fakeRecord(0).json, ...added.map((r) => r.json)].join('\n') + '\n',
    );

    expect(await waitForExit(watch.proc, 5_000)).toBe(0);
    const out = watch.output();
    expect(out).toContain(jsonPath(tmpDir, added[0].screenshot));
    expect(out).not.toContain(added[1].screenshot);
  });

  test('once mode driven by an external --after loop drains a burst in order', async () => {
    // The Gemini foreground loop: each iteration blocks for one record,
    // then re-invokes with that record's timestamp as --after. A burst
    // has to come out one per iteration, in order, losing nothing —
    // the blocking iteration and the --after catch-up have to agree on
    // where the cursor sits.
    const watch = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    const burst = [1, 2, 3, 4].map((i) => simulateCapture(tmpDir, i));

    // Iteration 1 — the watcher was already blocking when the burst
    // landed, so it emits the oldest of it and exits.
    expect(await waitForExit(watch.proc, 5_000)).toBe(0);
    const records = emittedRecords(watch.output());
    expect(records).toHaveLength(1);

    // Iterations 2..n — re-invoke with the last timestamp seen.
    for (let i = 1; i < burst.length; i++) {
      const r = runWatch([
        '--after', records[records.length - 1].timestamp,
        '--catch-up-one', '--directory', tmpDir,
      ]);
      expect(r.exitCode).toBe(0);
      const next = emittedRecords(r.stdout);
      expect(next).toHaveLength(1);
      records.push(...next);
    }

    expect(records.map((r) => r.screenshot.filename))
      .toEqual(burst.map((b) => path.join(tmpDir, b.screenshot)));
  });

  test('--after with pending captures emits them immediately', async () => {
    // log.json already has record 0 (from beforeEach). Add 2 more.
    simulateCapture(tmpDir, 1);
    simulateCapture(tmpDir, 2);

    const r0 = fakeRecord(0);
    const r1 = fakeRecord(1);
    const r2 = fakeRecord(2);

    // --after record 0: should show 2 pending (records 1 and 2).
    const after0 = runWatch(['--after', r0.timestamp, '--directory', tmpDir]);
    expect(after0.exitCode).toBe(0);
    expect(after0.stderr).toContain('2 pending captures');
    expect(after0.stdout).toContain(jsonPath(tmpDir, r1.screenshot));
    expect(after0.stdout).toContain(jsonPath(tmpDir, r2.screenshot));
    expect(after0.stdout).not.toContain(r0.screenshot);

    // --after record 1: should show 1 pending (record 2).
    const after1 = runWatch(['--after', r1.timestamp, '--directory', tmpDir]);
    expect(after1.exitCode).toBe(0);
    expect(after1.stderr).toContain('1 pending capture:');
    expect(after1.stdout).toContain(jsonPath(tmpDir, r2.screenshot));

    // --after record 2: nothing pending — script would block, so verify
    // it doesn't exit immediately.
    const after2 = startWatch(['--after', r2.timestamp, '--directory', tmpDir]);
    const code2 = await waitForExit(after2.proc, 1_500);
    // Should still be running (null = didn't exit within timeout).
    expect(code2).toBeNull();
    after2.kill();
  });

  test('--after resumes past the last record sharing the timestamp', async () => {
    // Records 1 and 2 share a timestamp. --after that timestamp is a
    // cursor onto the last of them, so neither copy replays and the
    // caller still advances.
    const r1 = simulateCapture(tmpDir, 1);
    const dup = simulateCaptureSharingTimestamp(tmpDir, 2, r1.timestamp);

    // Nothing follows the pair yet, so the watcher should wait for a new
    // capture. Matching the *first* copy instead would re-emit the second
    // here — and again on every follow-up call, never advancing.
    const idle = startWatch(['--after', r1.timestamp, '--catch-up-one',
                             '--directory', tmpDir]);
    expect(await waitForExit(idle.proc, 1_500)).toBeNull();
    idle.kill();

    // The tradeoff of landing on the last copy: a client that saw only the
    // first misses the second. Missing one record beats re-emitting it
    // forever, and unique timestamps keep it out of reach anyway.
    const r3 = simulateCapture(tmpDir, 3);
    const after = runWatch(['--after', r1.timestamp, '--directory', tmpDir]);
    expect(after.exitCode).toBe(0);
    expect(after.stderr).toContain('1 pending capture:');
    expect(after.stdout).toContain(jsonPath(tmpDir, r3.screenshot));
    expect(after.stdout).not.toContain(dup.screenshot);
  });

  test('--after + --loop emits pending then continues watching', async () => {
    // log.json has record 0 from beforeEach. Add record 1.
    simulateCapture(tmpDir, 1);

    const r0 = fakeRecord(0);
    const r1 = fakeRecord(1);

    // Start with --after r0.timestamp --loop. Should immediately emit
    // the pending capture (record 1), then keep watching.
    const watch = startWatch(['--after', r0.timestamp, '--loop', '--directory', tmpDir]);

    // Wait for the pending capture to appear in the output.
    await waitForPattern(watch.output, jsonPath(tmpDir, r1.screenshot), 1, 5_000);

    // Verify it emitted the pending capture.
    const out1 = watch.output();
    expect(out1).toContain('1 pending capture:');
    expect(out1).toContain(jsonPath(tmpDir, r1.screenshot));

    // The process should still be running (loop mode).
    expect(watch.proc.exitCode).toBeNull();

    // Now simulate another capture and verify the watcher picks it up.
    await new Promise((r) => setTimeout(r, 1200));
    const { screenshot: fn2 } = simulateCapture(tmpDir, 2);
    await waitForPattern(watch.output, jsonPath(tmpDir, fn2), 1, 5_000);

    watch.kill();
    const out2 = watch.output();
    expect(out2).toContain(jsonPath(tmpDir, fn2));
  });

  test('single-shot mode: records are pure JSONL with no blank separator', () => {
    // Records are emitted as JSONL (one per line) in every mode — no
    // blank line between them. log.json has record 0 (beforeEach); add
    // 2 more so --after r0 emits a batch of 2 records in one run.
    simulateCapture(tmpDir, 1);
    simulateCapture(tmpDir, 2);
    const r0 = fakeRecord(0);

    const r = runWatch(['--after', r0.timestamp, '--directory', tmpDir]);
    expect(r.exitCode).toBe(0);
    // Both records, each on its own line, no blank separator.
    const jsonLines = r.stdout.split('\n').filter((l) => l.startsWith('{'));
    expect(jsonLines.length).toBe(2);
    expect(r.stdout).not.toMatch(/}\n\n\{/);
  });

  test('loop mode: records are pure JSONL with no blank separator', async () => {
    // Same JSONL framing as single-shot. Catch up two pending records
    // via --after --loop, which the streaming skills consume line-by-line.
    simulateCapture(tmpDir, 1);
    simulateCapture(tmpDir, 2);
    const r0 = fakeRecord(0);
    const s2 = fakeRecord(2).screenshot;

    const watch = startWatch(['--after', r0.timestamp, '--loop', '--directory', tmpDir]);
    await waitForPattern(watch.output, jsonPath(tmpDir, s2), 1, 5_000);
    watch.kill();
    await waitForExit(watch.proc, 3_000);

    const out = watch.output();
    // Both records emitted, each on its own line...
    const jsonLines = out.split('\n').filter((l) => l.startsWith('{'));
    expect(jsonLines.length).toBe(2);
    // ...with no blank line between them.
    expect(out).not.toMatch(/}\n\n\{/);
  });

  test('loop mode: keeps looping — stays alive and emits the next record', async () => {
    // Direct regression guard for "--watch --loop stops after one
    // capture": if a per-record emit returns non-zero (e.g. emit_record
    // ending on a failed `&&` test under `set -e`), the poll loop's
    // `tail -1 | emit_record` pipeline aborts the script right after the
    // first emit. Assert both that the watcher is still running after the
    // first record AND that a second capture is actually emitted.
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    const { screenshot: s1 } = simulateCapture(tmpDir, 1);
    await waitForPattern(watch.output, jsonPath(tmpDir, s1), 1, 5_000);

    // The first record was emitted; the loop must NOT have exited.
    expect(watch.proc.exitCode).toBeNull();

    // A second capture must also be picked up — i.e. the loop kept going.
    await new Promise((r) => setTimeout(r, 1200));
    const { screenshot: s2 } = simulateCapture(tmpDir, 2);
    await waitForPattern(watch.output, jsonPath(tmpDir, s2), 1, 5_000);
    expect(watch.proc.exitCode).toBeNull();

    watch.kill();
    await waitForExit(watch.proc, 3_000);
  });

  test('--print_selection: keeps a delimiter after the selection block', async () => {
    // A multi-line Selection block must still be terminated by a blank
    // line, or the next record's JSON would be glued onto the
    // selection's last line (selection contents may lack a trailing
    // newline, as here). Exercised here under --loop.
    const selBody = '<p>no trailing newline</p>'; // deliberately no \n
    simulateCaptureWithSelection(tmpDir, 1, selBody);
    simulateCapture(tmpDir, 2);
    const r0 = fakeRecord(0);
    const s2 = fakeRecord(2).screenshot;

    const watch = startWatch([
      '--after', r0.timestamp, '--loop', '--print_selection', '--directory', tmpDir,
    ]);
    await waitForPattern(watch.output, jsonPath(tmpDir, s2), 1, 5_000);
    watch.kill();
    await waitForExit(watch.proc, 3_000);

    const out = watch.output();
    expect(out).toContain('Selection:');
    // Both records' JSON lines stand on their own line — record 2 is not
    // glued onto the selection contents.
    const jsonLines = out.split('\n').filter((l) => l.startsWith('{'));
    expect(jsonLines.length).toBe(2);
  });

  test('once mode: clearing the log (empty log.json) does not emit or exit; next capture does', async () => {
    // A user who truncates log.json leaves a zero-byte file behind.
    // The mtime bump must NOT produce a blank emission or exit the
    // once-mode watcher — the cleared state isn't a new capture.
    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    // Truncate to empty — simulates the user clearing the file.
    fs.writeFileSync(path.join(tmpDir, 'log.json'), '');
    await new Promise((r) => setTimeout(r, 1500));

    // Watcher is still running, no output emitted.
    expect(watch.proc.exitCode).toBeNull();
    expect(watch.output()).toBe('');

    // A fresh capture after the clear should be the emission that wins.
    const { screenshot } = simulateCapture(tmpDir, 1);
    const exitCode = await waitForExit(watch.proc, 5_000);
    expect(exitCode).toBe(0);
    expect(watch.output()).toContain(jsonPath(tmpDir, screenshot));
  });

  test('loop mode: clearing the log does not emit; subsequent captures do', async () => {
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    fs.writeFileSync(path.join(tmpDir, 'log.json'), '');
    await new Promise((r) => setTimeout(r, 1500));

    // Still running, no output from the clear.
    expect(watch.proc.exitCode).toBeNull();
    expect(watch.output()).toBe('');

    // Capture after clear — should be emitted.
    const { screenshot: s1 } = simulateCapture(tmpDir, 1);
    await waitForPattern(watch.output, jsonPath(tmpDir, s1), 1, 5_000);

    // Second capture — loop continues.
    await new Promise((r) => setTimeout(r, 1200));
    const { screenshot: s2 } = simulateCapture(tmpDir, 2);
    await waitForPattern(watch.output, jsonPath(tmpDir, s2), 1, 5_000);

    watch.kill();
  });

  test('--print_selection appends selection file contents after records that have one', () => {
    // Mix of records: record 0 has no selection (from beforeEach),
    // record 1 has a selection, record 2 has none. --after record 0
    // should emit records 1 and 2; the flag should expand record 1's
    // selection inline and leave record 2 alone.
    const selBody = '<p>hello selection</p>\nmore text\n';
    const r1 = simulateCaptureWithSelection(tmpDir, 1, selBody);
    const r2Info = simulateCapture(tmpDir, 2);
    const r0 = fakeRecord(0);

    const r = runWatch([
      '--after', r0.timestamp, '--print_selection', '--directory', tmpDir,
    ]);
    expect(r.exitCode).toBe(0);
    expect(r.stderr).toContain('2 pending captures');

    // Record 1's JSON line is followed by a blank line, "Selection:",
    // the selection file's contents, and another blank line before
    // record 2's JSON line.
    const block =
      `"selection":{"filename":"${jsonPath(tmpDir, r1.selection)}"},` +
      `"url":"http://example.com/page1"}\n` +
      `\n` +
      `Selection:\n` +
      selBody +
      `\n`;
    expect(r.stdout).toContain(block);
    // Record 2 has no selection, so no "Selection:" block and no trailing
    // blank line — it ends the JSONL stream on its own line.
    const r2Line =
      `{"timestamp":"${r2Info.timestamp}","screenshot":` +
      `{"filename":"${jsonPath(tmpDir, r2Info.screenshot)}"},` +
      `"url":"http://example.com/page2"}\n`;
    expect(r.stdout.endsWith(r2Line)).toBe(true);
  });

  test('--print_selection is a no-op for records without a selection', () => {
    // Record 0 from beforeEach, record 1 with no selection. --after r0
    // with --print_selection should emit r1 exactly like a plain run.
    simulateCapture(tmpDir, 1);
    const r0 = fakeRecord(0);

    const withFlag = runWatch([
      '--after', r0.timestamp, '--print_selection', '--directory', tmpDir,
    ]);
    const withoutFlag = runWatch([
      '--after', r0.timestamp, '--directory', tmpDir,
    ]);
    expect(withFlag.exitCode).toBe(0);
    expect(withoutFlag.exitCode).toBe(0);
    expect(withFlag.stdout).toBe(withoutFlag.stdout);
    expect(withFlag.stdout).not.toContain('Selection:');
  });

  test('--print_selection works in live watch mode', async () => {
    const watch = startWatch(['--print_selection', '--directory', tmpDir]);
    // Wait >1s so the simulated capture's mtime beats the seed file's.
    await new Promise((r) => setTimeout(r, 1200));

    const selBody = '<p>live watch selection</p>\n';
    const cap = simulateCaptureWithSelection(tmpDir, 1, selBody);

    const exitCode = await waitForExit(watch.proc, 5_000);
    expect(exitCode).toBe(0);

    const out = watch.output();
    expect(out).toContain(jsonPath(tmpDir, cap.screenshot));
    expect(out).toContain(jsonPath(tmpDir, cap.selection));
    expect(out).toContain('Selection:');
    expect(out).toContain(selBody);
  });

  test('--after with nonexistent timestamp warns and watches', async () => {
    const watch = startWatch([
      '--after', '2099-01-01T00:00:00.000Z', '--directory', tmpDir,
    ]);
    // Give it a moment to print the warning and enter the watch loop.
    await new Promise((r) => setTimeout(r, 1_000));

    const out = watch.output();
    expect(out).toContain('not found');
    expect(out).toContain('watching');

    // It should still be running (in watch mode after the warning).
    expect(watch.proc.exitCode).toBeNull();
    watch.kill();
  });
});

// ---- Concurrency tests -----------------------------------------------------

test.describe('SeeWhatISee.py --watch concurrency', () => {
  test.setTimeout(30_000);
  test('pidfile is created and cleaned up on exit', async () => {
    test.skip(WINDOWS, NEEDS_SIGNALS);
    const pidfile = path.join(tmpDir, '.watch.pid');

    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));

    expect(fs.existsSync(pidfile)).toBe(true);
    const pid = parseInt(fs.readFileSync(pidfile, 'utf8').trim(), 10);
    expect(pid).toBe(watch.proc.pid);

    watch.kill();
    await waitForExit(watch.proc, 3_000);

    // Give the EXIT trap a moment to run.
    await new Promise((r) => setTimeout(r, 200));
    expect(fs.existsSync(pidfile)).toBe(false);
  });

  test('starting a second watcher kills the first', async () => {
    const pidfile = path.join(tmpDir, '.watch.pid');

    const watch1 = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    expect(fs.existsSync(pidfile)).toBe(true);

    const watch2 = startWatch(['--directory', tmpDir]);
    const code1 = await waitForExit(watch1.proc, 5_000);
    // watch1 was terminated.
    expect(code1).not.toBeNull();

    // pidfile should now hold watch2's PID.
    await new Promise((r) => setTimeout(r, 500));
    expect(fs.existsSync(pidfile)).toBe(true);
    const pid2 = parseInt(fs.readFileSync(pidfile, 'utf8').trim(), 10);
    expect(pid2).toBe(watch2.proc.pid);

    watch2.kill();
    await waitForExit(watch2.proc, 3_000);
  });

  test('--stop kills the running watcher', async () => {
    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('Stopping existing watcher');

    const code = await waitForExit(watch.proc, 5_000);
    expect(code).not.toBeNull();
  });

  test('--stop with no watcher reports nothing to stop', () => {
    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('No watch to stop');
  });

  // The stop protocol is on by default; --no-lockfiles is the
  // opt-out for running watchers in parallel on one directory.
  test('--no-lockfiles publishes nothing and is not stoppable', async () => {
    const watch = startWatch(['--no-lockfiles', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));

    expect(fs.existsSync(path.join(tmpDir, '.watch.pid'))).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, '.watch-status.json'))).toBe(false);

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('No watch to stop');
    expect(watch.proc.exitCode).toBeNull();

    watch.kill();
    await waitForExit(watch.proc, 3_000);
  });

  test('two --no-lockfiles watchers coexist and both see a capture', async () => {
    const watch1 = startWatch(['--no-lockfiles', '--loop', '--directory', tmpDir]);
    const watch2 = startWatch(['--no-lockfiles', '--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    // Neither took the slot from the other.
    expect(watch1.proc.exitCode).toBeNull();
    expect(watch2.proc.exitCode).toBeNull();

    const capture = simulateCapture(tmpDir, 1);
    await waitForPattern(watch1.output, capture.timestamp, 1);
    await waitForPattern(watch2.output, capture.timestamp, 1);

    watch1.kill();
    watch2.kill();
    await waitForExit(watch1.proc, 3_000);
    await waitForExit(watch2.proc, 3_000);
  });

  // The old opt-in flag still turns the protocol on, for a bundle whose
  // watch wrapper predates this script.
  test('--pid-lockfile still publishes the session', async () => {
    const watch = startWatch(['--pid-lockfile', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));

    expect(fs.existsSync(path.join(tmpDir, '.watch.pid'))).toBe(true);

    watch.kill();
    await waitForExit(watch.proc, 3_000);
  });
});

// ---- Extension stop protocol ------------------------------------------------
//
// The extension's half of this lives in `src/capture/watch-status.ts`;
// the whole contract is written up in `docs/watch-protocol.md`.

test.describe('SeeWhatISee.py --watch stop protocol', () => {
  test.setTimeout(30_000);

  interface Status {
    sessionStarted: string;
    pid: number | null;
    expires: string;
    resumeAfter?: string;
  }

  /** Read `.watch-status.json`, or null if there isn't one. */
  function readStatus(): Status | null {
    const file = path.join(tmpDir, '.watch-status.json');
    if (!fs.existsSync(file)) return null;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  }

  /**
   * Write the file the Capture page's Stop button downloads, aimed at
   * the session currently published (which is what the page does: it
   * copies the id out of the status file it just read).
   */
  function requestStop(session = readStatus()?.sessionStarted): void {
    fs.writeFileSync(
      path.join(tmpDir, 'watch-stop.json'),
      JSON.stringify({ sessionStarted: session, requestedAt: new Date().toISOString() }) + '\n',
    );
  }

  test('publishes a status file while watching and clears it on exit', async () => {
    test.skip(WINDOWS, NEEDS_SIGNALS);
    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));

    const status = readStatus();
    expect(status?.pid).toBe(watch.proc.pid);
    // Both stamps are ISO 8601 in UTC, which is what the extension's
    // `Date.parse` freshness check assumes, and the lease is still
    // running.
    expect(Date.parse(status!.sessionStarted)).toBeGreaterThan(0);
    expect(Date.parse(status!.expires)).toBeGreaterThan(Date.now());

    watch.kill();
    await waitForExit(watch.proc, 3_000);
    await new Promise((r) => setTimeout(r, 200));
    expect(readStatus()).toBeNull();
  });

  test('a stop file stops a --loop watcher and takes every file with it', async () => {
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    expect(readStatus()).not.toBeNull();

    requestStop();
    // A requested shutdown is a clean one, not a signalled 143. The
    // process ending is itself the end of the watch, so 0 misleads
    // nobody.
    expect(await waitForExit(watch.proc, 5_000)).toBe(0);
    expect(watch.output()).toContain('Stopping: stop requested');

    // Everything the protocol wrote is gone, so the Capture page sees
    // no watcher and the next one isn't stopped by a stale request.
    expect(readStatus()).toBeNull();
    expect(fs.existsSync(path.join(tmpDir, 'watch-stop.json'))).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, '.watch.pid'))).toBe(false);
  });

  test('a stop file stops a single-shot watcher, which exits 3', async () => {
    // The single-shot wrappers are one iteration of a loop the agent
    // re-runs, so "stopped" has to be distinguishable from "here is
    // your capture" — 0 with nothing on stdout would just start the
    // next iteration.
    const watch = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    expect(readStatus()?.pid).toBe(watch.proc.pid);

    requestStop();
    expect(await waitForExit(watch.proc, 5_000)).toBe(3);
    expect(watch.output()).toContain('Stopping: stop requested');
    expect(readStatus()).toBeNull();
    expect(fs.existsSync(path.join(tmpDir, 'watch-stop.json'))).toBe(false);
  });

  test('--stop ends the single-shot run an agent loop is waiting in', async () => {
    const watch = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('Stopping existing watcher');
    // Asked for with SIGUSR1, so it is a clean 3 like a Capture-page
    // request — not a signalled 143 the agent would read as a crash.
    expect(await waitForExit(watch.proc, 5_000)).toBe(3);
    expect(watch.output()).toContain('Stopping: stop requested');
    expect(readStatus()).toBeNull();
  });

  test('a takeover stops the replaced watcher cleanly', async () => {
    const watch1 = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));

    const watch2 = startWatch(['--catch-up-one', '--directory', tmpDir]);
    // SIGUSR2 rather than SIGUSR1, so the outgoing watcher can say
    // which of the two happened.
    expect(await waitForExit(watch1.proc, 5_000)).toBe(3);
    expect(watch1.output()).toContain('Stopping: replaced by a new watcher');
    // The point is the handoff, not just the death: the incoming
    // watcher holds the slot afterwards.
    await new Promise((r) => setTimeout(r, 500));
    expect(readStatus()?.pid).toBe(watch2.proc.pid);

    watch2.kill();
    await waitForExit(watch2.proc, 3_000);
  });

  test('a watcher that ignores the stop signal is killed anyway', async () => {
    test.skip(WINDOWS, NEEDS_SIGNALS);
    // The escalation path: SIGUSR1, then SIGTERM, then SIGKILL. Stand
    // in for a wedged watcher with a process that ignores the first
    // two, and claim the slot on its behalf.
    const deaf = spawn('python3', [
      '-c',
      'import signal, time\n'
      + 'signal.signal(signal.SIGUSR1, signal.SIG_IGN)\n'
      + 'signal.signal(signal.SIGTERM, signal.SIG_IGN)\n'
      // Short-lived, so a failed assertion can't leave it running for
      // the rest of the suite.
      + 'time.sleep(15)\n',
    ], { stdio: 'ignore' });
    await new Promise((r) => setTimeout(r, 300));
    fs.writeFileSync(path.join(tmpDir, '.watch.pid'), `${deaf.pid}\n`);
    // Its own deadline, so a regression reads as "never signalled"
    // rather than an opaque test timeout.
    const signalled = Promise.race([
      new Promise<string | null>((resolve) => {
        deaf.on('exit', (_code, sig) => resolve(sig));
      }),
      new Promise<string>((resolve) => setTimeout(() => resolve('none'), 10_000)),
    ]);

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('Stopping existing watcher');
    expect(await signalled).toBe('SIGKILL');
  });

  test('a leftover stop file does not stop the next watcher', async () => {
    // Nobody answered this one — the watch it was aimed at was already
    // over by the time it landed. A request naming no session at all
    // (an older extension, or one caught mid-write) is the same kind
    // of leftover: unanswerable, so swept rather than obeyed.
    fs.writeFileSync(
      path.join(tmpDir, 'watch-stop.json'),
      JSON.stringify({ requestedAt: new Date().toISOString() }) + '\n',
    );

    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1_000));

    expect(watch.proc.exitCode).toBeNull();
    expect(fs.existsSync(path.join(tmpDir, 'watch-stop.json'))).toBe(false);
    expect(readStatus()?.pid).toBe(watch.proc.pid);

    watch.kill();
    await waitForExit(watch.proc, 3_000);
  });

  test('a takeover republishes the status file for the new watcher', async () => {
    const watch1 = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));

    const watch2 = startWatch(['--directory', tmpDir]);
    expect(await waitForExit(watch1.proc, 5_000)).not.toBeNull();
    await new Promise((r) => setTimeout(r, 500));

    // The status file names the live watcher, not the one it replaced
    // — whose own exit must not have cleared it out from under it.
    expect(readStatus()?.pid).toBe(watch2.proc.pid);

    watch2.kill();
    await waitForExit(watch2.proc, 3_000);
  });

  test('a malformed status file breaks neither --stop nor a new watcher', async () => {
    // Every shape that isn't the object we write — hand-edited, half a
    // file, someone else's JSON. Reading one happens on the exit path
    // of every watcher, so it must not raise.
    for (const contents of ['null', '[]', '"x"', '42', 'not json', '', '{}']) {
      fs.writeFileSync(path.join(tmpDir, '.watch-status.json'), contents);
      const stop = runAction(['--stop', '--directory', tmpDir]);
      expect(stop.exitCode, `--stop on a status file of ${contents}`).toBe(0);
      expect(stop.stderr).toBe('');
      // Nothing live is named in there, so it goes.
      expect(fs.existsSync(path.join(tmpDir, '.watch-status.json'))).toBe(false);
    }

    fs.writeFileSync(path.join(tmpDir, '.watch-status.json'), 'null');
    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1_000));
    expect(watch.proc.exitCode).toBeNull();
    expect(readStatus()?.pid).toBe(watch.proc.pid);

    watch.kill();
    await waitForExit(watch.proc, 3_000);
  });

  test('--stop finds the watcher through the status file alone', async () => {
    // The deprecated pidfile is a fallback, not the way in: a watcher
    // whose pidfile was lost (hand-deleted, or an older --stop that
    // raced) is still named by the status file, and must still stop.
    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    fs.rmSync(path.join(tmpDir, '.watch.pid'));

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('Stopping existing watcher');
    expect(await waitForExit(watch.proc, 5_000)).not.toBeNull();
  });

  test('--stop still falls back to the pidfile for an older watcher', async () => {
    test.skip(WINDOWS, NEEDS_SIGNALS);
    // What a watcher from a version that publishes no status file
    // leaves behind: a pidfile, and nothing else.
    const sleeper = spawn('sleep', ['300'], { stdio: 'ignore' });
    fs.writeFileSync(path.join(tmpDir, '.watch.pid'), `${sleeper.pid}\n`);

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('Stopping existing watcher');
    // Signal 0 rather than the exit code: a SIGTERMed process reports
    // `null` for its code, which `waitForExit` also uses for a timeout.
    const alive = (): boolean => {
      try { process.kill(sleeper.pid!, 0); return true; } catch { return false; }
    };
    for (let i = 0; i < 50 && alive(); i++) await new Promise((r) => setTimeout(r, 100));
    expect(alive()).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, '.watch.pid'))).toBe(false);
  });

  test('a dead status file does not mask a live older watcher', async () => {
    test.skip(WINDOWS, NEEDS_SIGNALS);
    // The cross-version case the pidfile exists for: a new watcher was
    // SIGKILLed (its status file survives, naming a corpse), then an
    // older-version watcher took the slot and knows only the pidfile.
    // Reading the status file alone would report nothing to stop.
    const sleeper = spawn('sleep', ['300'], { stdio: 'ignore' });
    fs.writeFileSync(
      path.join(tmpDir, '.watch-status.json'),
      JSON.stringify({ sessionStarted: 'x', pid: 999999999, expires: 'x' }) + '\n',
    );
    fs.writeFileSync(path.join(tmpDir, '.watch.pid'), `${sleeper.pid}\n`);

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('Stopping existing watcher');
    const alive = (): boolean => {
      try { process.kill(sleeper.pid!, 0); return true; } catch { return false; }
    };
    for (let i = 0; i < 50 && alive(); i++) await new Promise((r) => setTimeout(r, 100));
    expect(alive()).toBe(false);
    expect(readStatus()).toBeNull();
  });

  test('a status file naming pid 0 signals nothing', async () => {
    // `os.kill(0, ...)` is "my whole process group" — for a watcher an
    // agent started, that is the agent. A corrupt status file must
    // never reach it. This test would kill its own runner if it did.
    fs.writeFileSync(
      path.join(tmpDir, '.watch-status.json'),
      JSON.stringify({ sessionStarted: 'x', pid: 0, expires: 'x' }) + '\n',
    );
    fs.writeFileSync(path.join(tmpDir, '.watch.pid'), '0\n');

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.exitCode).toBe(0);
    expect(stop.stdout).toContain('No watch to stop');
    expect(readStatus()).toBeNull();
    expect(fs.existsSync(path.join(tmpDir, '.watch.pid'))).toBe(false);
  });

  test('a new watcher sweeps up temp files a hard kill left behind', async () => {
    const orphan = path.join(tmpDir, '.watch-status.json.999999999.tmp');
    fs.writeFileSync(orphan, '{}');

    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    expect(fs.existsSync(orphan)).toBe(false);
    expect(readStatus()?.pid).toBe(watch.proc.pid);

    watch.kill();
    await waitForExit(watch.proc, 3_000);
  });

  test('--stop clears the files a killed watcher left behind', async () => {
    // A watcher that died without running its cleanup (SIGKILL, or the
    // machine losing power), plus a stop request nobody answered.
    fs.writeFileSync(path.join(tmpDir, '.watch.pid'), '999999999\n');
    fs.writeFileSync(
      path.join(tmpDir, '.watch-status.json'),
      JSON.stringify({ sessionStarted: 'x', pid: 999999999, expires: 'x' }) + '\n',
    );
    requestStop();

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('No watch to stop');
    expect(readStatus()).toBeNull();
    expect(fs.existsSync(path.join(tmpDir, 'watch-stop.json'))).toBe(false);
    expect(fs.existsSync(path.join(tmpDir, '.watch.pid'))).toBe(false);
  });

  // ---- The gap between two runs of a single-shot loop ---------------------
  //
  // The agent's turn: it has a record to describe, and no run of the
  // script is alive. The session stays published across it, leased,
  // which is what keeps the watch visible and stoppable. See
  // docs/watch-protocol.md.

  test('a single-shot run hands the session on instead of ending it', async () => {
    const watch = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    const session = readStatus()?.sessionStarted;
    expect(session).toBeTruthy();

    const capture = simulateCapture(tmpDir, 1);
    expect(await waitForExit(watch.proc, 5_000)).toBe(0);

    // Same session, no run in flight, and the --after the next run is
    // expected to carry.
    const gap = readStatus();
    expect(gap?.sessionStarted).toBe(session);
    expect(gap?.pid).toBeNull();
    expect(gap?.resumeAfter).toBe(capture.timestamp);
    expect(Date.parse(gap!.expires)).toBeGreaterThan(Date.now());
    // The pidfile is the run's, not the session's.
    expect(fs.existsSync(path.join(tmpDir, '.watch.pid'))).toBe(false);
  });

  test('the next run of the loop resumes the same session', async () => {
    const first = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    const session = readStatus()?.sessionStarted;
    const capture = simulateCapture(tmpDir, 1);
    await waitForExit(first.proc, 5_000);

    const next = startWatch(['--catch-up-one', '--after', capture.timestamp,
                             '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    expect(readStatus()?.sessionStarted).toBe(session);
    expect(readStatus()?.pid).toBe(next.proc.pid);

    next.kill();
    await waitForExit(next.proc, 3_000);
  });

  test('a watch started fresh in the gap is a new session', async () => {
    const first = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    const session = readStatus()?.sessionStarted;
    simulateCapture(tmpDir, 1);
    await waitForExit(first.proc, 5_000);

    // No --after: this is a user starting a watch, not the loop coming
    // back for its next capture.
    const fresh = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    expect(readStatus()?.sessionStarted).not.toBe(session);

    fresh.kill();
    await waitForExit(fresh.proc, 3_000);
  });

  test('a stop clicked in the gap stops the next run on entry', async () => {
    const first = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    const capture = simulateCapture(tmpDir, 1);
    await waitForExit(first.proc, 5_000);

    // The Capture page's button, landing while the agent is busy.
    requestStop();

    // No capture is simulated: the run must not wait for one.
    const next = runWatch(['--catch-up-one', '--after', capture.timestamp,
                           '--directory', tmpDir]);
    expect(next.exitCode).toBe(3);
    expect(next.stderr).toContain('Stopping: stop requested');
    expect(readStatus()).toBeNull();
    expect(fs.existsSync(path.join(tmpDir, 'watch-stop.json'))).toBe(false);
  });

  test('a stop aimed at another session does not stop this one', async () => {
    const first = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    const capture = simulateCapture(tmpDir, 1);
    await waitForExit(first.proc, 5_000);

    // A request left over from a watch that is long over.
    requestStop('1999-01-01T00:00:00.000000Z');

    const next = startWatch(['--catch-up-one', '--after', capture.timestamp,
                             '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    expect(next.proc.exitCode).toBeNull();
    expect(fs.existsSync(path.join(tmpDir, 'watch-stop.json'))).toBe(false);

    next.kill();
    await waitForExit(next.proc, 3_000);
  });

  test('--stop in the gap queues a request for the next run', async () => {
    const first = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    const session = readStatus()?.sessionStarted;
    const capture = simulateCapture(tmpDir, 1);
    await waitForExit(first.proc, 5_000);

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('will stop when the agent next runs it');

    // The request names the session, and the record survives — it is
    // the only thing that lets the next run recognize the request as
    // its own — but its lease is spent, so the page stops showing it.
    const request = JSON.parse(
      fs.readFileSync(path.join(tmpDir, 'watch-stop.json'), 'utf8'));
    expect(request.sessionStarted).toBe(session);
    expect(readStatus()?.sessionStarted).toBe(session);
    expect(Date.parse(readStatus()!.expires)).toBeLessThanOrEqual(Date.now());

    const next = runWatch(['--catch-up-one', '--after', capture.timestamp,
                           '--directory', tmpDir]);
    expect(next.exitCode).toBe(3);
    expect(readStatus()).toBeNull();
  });

  test('--stop still queues after the gap lease has run out', async () => {
    // An agent turn longer than the gap lease: the watch stops being
    // advertised, but the loop is still going to come back. Refusing
    // to queue there would lose the stop rather than defer it — the
    // next run would mint a new session and carry on watching.
    const first = startWatch(['--catch-up-one', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    const capture = simulateCapture(tmpDir, 1);
    await waitForExit(first.proc, 5_000);
    // Age the lease rather than waiting out the real one.
    const stale = { ...readStatus()!, expires: '2020-01-01T00:00:00Z' };
    fs.writeFileSync(
      path.join(tmpDir, '.watch-status.json'), JSON.stringify(stale) + '\n');

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('will stop when the agent next runs it');

    const next = runWatch(['--catch-up-one', '--after', capture.timestamp,
                           '--directory', tmpDir]);
    expect(next.exitCode).toBe(3);
    expect(readStatus()).toBeNull();
  });

  test('a killed --loop watcher leaves its place, but no lease', async () => {
    test.skip(WINDOWS, NEEDS_SIGNALS);
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 500));
    const capture = simulateCapture(tmpDir, 1);
    await waitForPattern(watch.output, 'page1', 1);

    // It emitted without exiting, so it still holds the slot itself.
    await expect.poll(() => readStatus()?.resumeAfter).toBe(capture.timestamp);
    expect(readStatus()?.pid).toBe(watch.proc.pid);

    watch.kill();
    expect(await waitForExit(watch.proc, 3_000)).toBe(143);
    expect(readStatus()).toMatchObject({ pid: null, resumeAfter: capture.timestamp });
    // Already expired, so the Capture page shows no watch.
    expect(Date.parse(readStatus()!.expires)).toBeLessThanOrEqual(Date.now());
  });

  test('--resume emits what was captured since the killed watch, even its first',
    async () => {
      // Here before the watch started, so never emitted.
      simulateCapture(tmpDir, 1);
      const first = startWatch(['--loop', '--directory', tmpDir]);
      await expect.poll(() => readStatus()?.resumeAfter).toBeTruthy();
      const session = readStatus()!.sessionStarted;
      first.kill();
      await waitForExit(first.proc, 3_000);
      simulateCapture(tmpDir, 2);

      const second = startWatch(['--loop', '--resume', '--directory', tmpDir]);
      try {
        await waitForPattern(second.output, 'page2', 1);
        simulateCapture(tmpDir, 3);
        await waitForPattern(second.output, 'page3', 1);
        expect(emittedRecords(second.output())).toHaveLength(2);
        expect(readStatus()?.sessionStarted).toBe(session);
      } finally {
        second.kill();
      }
    });

  test('--stop after a kill stops the --resume run', async () => {
    test.skip(WINDOWS, NEEDS_SIGNALS);
    simulateCapture(tmpDir, 1);
    const first = startWatch(['--loop', '--directory', tmpDir]);
    await expect.poll(() => readStatus()?.resumeAfter).toBeTruthy();
    first.kill();
    await waitForExit(first.proc, 3_000);

    const stop = runAction(['--stop', '--directory', tmpDir]);
    expect(stop.stdout).toContain('will stop when the agent next runs it');
    const next = runWatch(['--loop', '--resume', '--directory', tmpDir]);
    expect(next.exitCode).toBe(0);
    expect(next.stderr).toContain('Stopping: stop requested');
    expect(readStatus()).toBeNull();
  });

  test('--resume with nothing to resume watches as usual', async () => {
    const watch = startWatch(['--loop', '--resume', '--directory', tmpDir]);
    try {
      await waitForPattern(watch.output, 'no killed watch to resume', 1);
      await expect.poll(() => readStatus()?.pid).toBe(watch.proc.pid);
      simulateCapture(tmpDir, 1);
      await waitForPattern(watch.output, 'page1', 1);
    } finally {
      watch.kill();
    }
  });

  test('--resume waits for a log that cannot be read at first', async () => {
    test.skip(NO_FILE_MODES, 'needs file permissions that apply to this user');
    simulateCapture(tmpDir, 1);
    const log = path.join(tmpDir, 'log.json');
    const first = startWatch(['--loop', '--directory', tmpDir]);
    await expect.poll(() => readStatus()?.resumeAfter).toBeTruthy();
    first.kill();
    await waitForExit(first.proc, 3_000);
    simulateCapture(tmpDir, 2);
    fs.chmodSync(log, 0o000);

    const second = startWatch(['--loop', '--resume', '--directory', tmpDir]);
    try {
      await expect.poll(() => readStatus()?.pid).toBe(second.proc.pid);
      await new Promise((r) => setTimeout(r, 700));
      expect(second.output()).toBe('');
      fs.chmodSync(log, 0o644);
      await waitForPattern(second.output, 'page2', 1);
      expect(emittedRecords(second.output())).toHaveLength(1);
    } finally {
      second.kill();
    }
  });

  test('a log that cannot be read for a moment loses and repeats nothing', async () => {
    test.skip(NO_FILE_MODES, 'needs file permissions that apply to this user');
    simulateCapture(tmpDir, 1);
    const log = path.join(tmpDir, 'log.json');
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    try {
      await expect.poll(() => readStatus()?.resumeAfter).toBeTruthy();
      // Swapped in unreadable, so no poll can read it before the chmod.
      const next = path.join(tmpDir, 'next.json');
      fs.copyFileSync(log, next);
      fs.appendFileSync(next,
        JSON.stringify({ timestamp: '2030-01-01T00:00:00.000Z', url: 'http://x/page2' }) + '\n');
      fs.chmodSync(next, 0o000);
      fs.renameSync(next, log);
      await new Promise((r) => setTimeout(r, 1_200));
      expect(emittedRecords(watch.output())).toHaveLength(0);
      fs.chmodSync(log, 0o644);
      await waitForPattern(watch.output, 'page2', 1);
      expect(emittedRecords(watch.output())).toHaveLength(1);
    } finally {
      watch.kill();
    }
  });
});

// ---- Config file (.SeeWhatISee) tests ---------------------------------------

test.describe('SeeWhatISee.py --watch config file', () => {
  test.setTimeout(30_000);

  // These tests run watch.sh from a temp directory that contains a
  // .SeeWhatISee config file pointing at the tmpDir created by the
  // outer beforeEach. This tests the "look in current directory" path
  // without touching $HOME (which we can't safely modify in tests).
  let cfgDir: string;

  test.beforeEach(() => {
    cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'swis-cfg-'));
  });

  test.afterEach(() => {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  });

  test('reads directory from .SeeWhatISee in the current directory', async () => {
    fs.writeFileSync(path.join(cfgDir, '.SeeWhatISee'), `directory=${tmpDir}\n`);

    // Start watch.sh without --directory; it should find .SeeWhatISee.
    const watch = startWatch([], { cwd: cfgDir });
    await new Promise((r) => setTimeout(r, 1200));

    simulateCapture(tmpDir, 1);
    const exitCode = await waitForExit(watch.proc, 5_000);
    expect(exitCode).toBe(0);

    const out = watch.output();
    const { screenshot } = fakeRecord(1);
    expect(out).toContain(screenshot);
  });

  test('--directory flag overrides .SeeWhatISee config', async () => {
    // Config points to a nonexistent dir; --directory should override it.
    fs.writeFileSync(path.join(cfgDir, '.SeeWhatISee'), 'directory=/nonexistent/path\n');

    const watch = startWatch(['--directory', tmpDir], { cwd: cfgDir });
    await new Promise((r) => setTimeout(r, 1200));

    simulateCapture(tmpDir, 1);
    const exitCode = await waitForExit(watch.proc, 5_000);
    expect(exitCode).toBe(0);

    const out = watch.output();
    const { screenshot } = fakeRecord(1);
    expect(out).toContain(screenshot);
  });

  test('errors on unrecognized option in config file', () => {
    fs.writeFileSync(
      path.join(cfgDir, '.SeeWhatISee'),
      `directory=${tmpDir}\nbadoption=foo\n`,
    );

    const r = runWatch([], { cwd: cfgDir });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toContain('unrecognized option');
    expect(r.stderr).toContain('line 2');
  });

  test('skips comments and blank lines in config file', async () => {
    fs.writeFileSync(
      path.join(cfgDir, '.SeeWhatISee'),
      `# This is a comment\n\n  # Indented comment\ndirectory=${tmpDir}\n`,
    );

    const watch = startWatch([], { cwd: cfgDir });
    await new Promise((r) => setTimeout(r, 1200));

    simulateCapture(tmpDir, 1);
    const exitCode = await waitForExit(watch.proc, 5_000);
    expect(exitCode).toBe(0);

    const out = watch.output();
    const { screenshot } = fakeRecord(1);
    expect(out).toContain(screenshot);
  });

  test('handles quoted directory values in config', async () => {
    fs.writeFileSync(path.join(cfgDir, '.SeeWhatISee'), `directory="${tmpDir}"\n`);

    const watch = startWatch([], { cwd: cfgDir });
    await new Promise((r) => setTimeout(r, 1200));

    simulateCapture(tmpDir, 1);
    const exitCode = await waitForExit(watch.proc, 5_000);
    expect(exitCode).toBe(0);

    const out = watch.output();
    const { screenshot } = fakeRecord(1);
    expect(out).toContain(screenshot);
  });
});

test.describe('SeeWhatISee.py --watch paused captures', () => {
  test.setTimeout(30_000);

  test('--loop steps over a paused capture and emits the next one', async () => {
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    const paused = simulatePausedCapture(tmpDir, 1);
    await new Promise((r) => setTimeout(r, 1200));
    const wanted = simulateCapture(tmpDir, 2);
    await new Promise((r) => setTimeout(r, 1500));

    const out = watch.output();
    expect(out).toContain(wanted.screenshot);
    expect(out).not.toContain(paused.screenshot);
    watch.kill();
  });

  test('once mode keeps waiting through a paused capture', async () => {
    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    // The record the user paused: a single-shot run must not end on it,
    // or the agent's turn is spent on a capture it was told to ignore.
    const paused = simulatePausedCapture(tmpDir, 1);
    expect(await waitForExit(watch.proc, 2_000)).toBeNull();
    expect(watch.output()).not.toContain(paused.screenshot);

    const wanted = simulateCapture(tmpDir, 2);
    expect(await waitForExit(watch.proc, 5_000)).toBe(0);
    expect(watch.output()).toContain(wanted.screenshot);
  });

  test('--after catch-up drops paused records from the pending batch', async () => {
    const r0 = fakeRecord(0);
    const paused = simulatePausedCapture(tmpDir, 1);
    const wanted = simulateCapture(tmpDir, 2);

    const r = runWatch(['--after', r0.timestamp, '--directory', tmpDir]);
    expect(r.exitCode).toBe(0);
    expect(r.stderr).toContain('1 pending capture:');
    expect(r.stdout).toContain(jsonPath(tmpDir, wanted.screenshot));
    expect(r.stdout).not.toContain(paused.screenshot);
  });

  test('--after catch-up with only paused records goes back to waiting', async () => {
    const r0 = fakeRecord(0);
    simulatePausedCapture(tmpDir, 1);

    // Nothing the watcher may have, so the run blocks rather than
    // returning an empty batch to the agent.
    const watch = startWatch(['--after', r0.timestamp, '--catch-up-one',
                              '--directory', tmpDir]);
    expect(await waitForExit(watch.proc, 2_000)).toBeNull();

    const wanted = simulateCapture(tmpDir, 2);
    expect(await waitForExit(watch.proc, 5_000)).toBe(0);
    expect(watch.output()).toContain(wanted.screenshot);
  });

  test('--get-latest still shows a paused capture', () => {
    const paused = simulatePausedCapture(tmpDir, 1);
    const r = runAction(['--get-latest', '--directory', tmpDir]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain(paused.screenshot);
  });

});

test.describe('SeeWhatISee.py --watch deleted captures', () => {
  test.setTimeout(30_000);

  /**
   * Replace a record in log.json with the tombstone the History page's
   * delete leaves — `{ timestamp, deleted: true }` — rewriting the file
   * the way the extension does.
   */
  function simulateDeletion(dir: string, timestamp: string): void {
    const logPath = path.join(dir, 'log.json');
    const lines = fs.readFileSync(logPath, 'utf8').split('\n').map((line) => {
      if (!line.trim()) return line;
      const record = JSON.parse(line) as { timestamp: string };
      return record.timestamp === timestamp
        ? JSON.stringify({ timestamp, deleted: true })
        : line;
    });
    fs.writeFileSync(logPath, lines.join('\n'));
  }

  test('--after a deleted record still resumes from its place', () => {
    // The whole reason the tombstone keeps its timestamp: a watcher
    // handed the deleted record's timestamp as its cursor must not
    // fall back to "not found; watching as usual".
    const r1 = simulateCapture(tmpDir, 1);
    const wanted = simulateCapture(tmpDir, 2);
    simulateDeletion(tmpDir, r1.timestamp);

    const r = runWatch(['--after', r1.timestamp, '--directory', tmpDir]);
    expect(r.exitCode).toBe(0);
    expect(r.stderr).not.toContain('not found');
    expect(r.stdout).toContain(jsonPath(tmpDir, wanted.screenshot));
  });

  test('a deletion while watching does not wake the agent', async () => {
    const r1 = simulateCapture(tmpDir, 1);
    const watch = startWatch(['--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));

    // Deleting the newest record rewrites the very line the cursor sits
    // on. The watcher must step over the tombstone, not hand it over,
    // and not replay anything either.
    simulateDeletion(tmpDir, r1.timestamp);
    expect(await waitForExit(watch.proc, 2_000)).toBeNull();
    expect(watch.output()).not.toContain(r1.screenshot);

    const wanted = simulateCapture(tmpDir, 2);
    expect(await waitForExit(watch.proc, 5_000)).toBe(0);
    expect(watch.output()).toContain(wanted.screenshot);
    expect(watch.output()).not.toContain(r1.screenshot);
  });

  test('--loop keeps its place when the record under its cursor is deleted', async () => {
    // The loop's cursor is the last line it emitted. If that record is
    // deleted in the same rewrite that brings new captures, the line is
    // gone but its timestamp survives in the tombstone; the cursor must
    // resume from there and emit *every* newer capture, not just the
    // last line.
    const r1 = simulateCapture(tmpDir, 1);
    const watch = startWatch(['--loop', '--directory', tmpDir]);
    await new Promise((r) => setTimeout(r, 1200));
    expect(watch.output()).not.toContain(r1.screenshot);

    const r2 = fakeRecord(2);
    const r3 = fakeRecord(3);
    const logPath = path.join(tmpDir, 'log.json');
    // The tombstone replaces the record in place, as the extension
    // writes it, with the new captures appended after.
    const lines = fs.readFileSync(logPath, 'utf8').split('\n')
      .filter((line) => line.trim())
      .map((line) => (line.includes(r1.timestamp)
        ? JSON.stringify({ timestamp: r1.timestamp, deleted: true })
        : line));
    fs.writeFileSync(logPath, [...lines, r2.json, r3.json].join('\n') + '\n');
    await new Promise((r) => setTimeout(r, 1500));

    const out = watch.output();
    expect(out).toContain(r2.screenshot);
    expect(out).toContain(r3.screenshot);
    expect(out).not.toContain(r1.screenshot);
    watch.kill();
  });

  test('--get-latest skips trailing tombstones, and says when nothing else is left', () => {
    // Deleting the last few captures in a row is the common shape:
    // several tombstones at the tail, the live record behind them.
    const r0 = fakeRecord(0);
    const r1 = simulateCapture(tmpDir, 1);
    const r2 = simulateCapture(tmpDir, 2);
    simulateDeletion(tmpDir, r1.timestamp);
    simulateDeletion(tmpDir, r2.timestamp);
    const r = runAction(['--get-latest', '--directory', tmpDir]);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain(r0.screenshot);
    expect(r.stdout).not.toContain(r1.screenshot);
    expect(r.stdout).not.toContain(r2.screenshot);

    simulateDeletion(tmpDir, r0.timestamp);
    const none = runAction(['--get-latest', '--directory', tmpDir]);
    expect(none.exitCode).not.toBe(0);
    expect(none.stderr).toContain('has been deleted');
  });
});

// Windows has no SIGUSR1 / SIGUSR2, and the script drops to asking by
// file there. Taking the signals away before running it exercises that
// path on any platform.
test.describe('without signals (as on Windows)', () => {
  const NO_SIGNALS = [
    '-c',
    'import runpy, signal, sys\n'
    + 'for name in ("SIGUSR1", "SIGUSR2"):\n'
    + '    if hasattr(signal, name): delattr(signal, name)\n'
    + 'sys.argv = sys.argv[1:]\n'
    + 'runpy.run_path(sys.argv[0], run_name="__main__")\n',
    SCRIPT,
  ];
  let dir: string;
  const running: ChildProcess[] = [];

  const status = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, '.watch-status.json'), 'utf8'));
    } catch { return null; }
  };
  const run = (...args: string[]) =>
    runScript('python3', [...NO_SIGNALS, ...args, '--directory', dir]);
  /** Start a watch and wait until it has published itself. */
  async function watch(...args: string[]) {
    const proc = spawn('python3', [...NO_SIGNALS, '--watch', ...args, '--directory', dir], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.push(proc);
    let output = '';
    proc.stdout!.on('data', (d: Buffer) => { output += d; });
    proc.stderr!.on('data', (d: Buffer) => { output += d; });
    await expect.poll(() => status()?.pid).toBe(proc.pid);
    return { proc, output: () => output };
  }

  test.beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swis-nosig-'));
  });
  test.afterEach(() => {
    for (const proc of running.splice(0)) proc.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  test('--stop stops a running watch', async () => {
    const { proc, output } = await watch();
    expect(run('--stop').stdout).toContain('Stopping existing watcher');
    expect(await waitForExit(proc)).toBe(3);
    expect(output()).toContain('Stopping: stop requested');
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  test('a new watcher takes over from a running one', async () => {
    const first = await watch('--loop');
    const second = await watch('--loop');
    expect(await waitForExit(first.proc)).toBe(0);
    expect(first.output()).toContain('Stopping: replaced by a new watcher');
    // The outgoing watcher must leave the new one's files alone.
    expect(status()?.pid).toBe(second.proc.pid);
    expect(second.proc.exitCode).toBeNull();
  });

  test('--stop clears up after a watcher that was killed', async () => {
    const { proc } = await watch();
    proc.kill('SIGKILL');
    await waitForExit(proc);
    expect(status()).not.toBeNull();
    expect(run('--stop').stdout).toContain('No watch to stop');
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  test('--resume goes on from a watch that had no chance to clean up', async () => {
    const line = (n: number) => JSON.stringify(
      { timestamp: `2026-04-08T12:00:0${n}.000Z`, url: `http://x/page${n}` }) + '\n';
    const log = path.join(dir, 'log.json');
    fs.writeFileSync(log, line(1));
    const first = await watch('--loop');
    await expect.poll(() => status()?.resumeAfter).toBeTruthy();
    // Ending a process on Windows gives it no signal to handle.
    first.proc.kill('SIGKILL');
    await waitForExit(first.proc);
    fs.appendFileSync(log, line(2));
    const second = await watch('--loop', '--resume');
    await waitForPattern(second.output, 'page2', 1);
    expect(second.output()).not.toContain('page1');
  });

  test('--stop is not lost when the run hands back instead of answering', async () => {
    const stamp = '2026-04-08T12:00:00.000Z';
    const file = path.join(dir, '.watch-status.json');
    const live = {
      sessionStarted: '2026-04-08T11:00:00.000000Z', pid: 999999, expires: '2099-01-01T00:00:00Z',
    };
    fs.writeFileSync(file, JSON.stringify(live));
    const stop = spawn('python3', [...NO_SIGNALS, '--stop', '--directory', dir], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    running.push(stop);
    let output = '';
    stop.stdout!.on('data', (d: Buffer) => { output += d; });
    await expect.poll(() => fs.existsSync(path.join(dir, 'watch-stop.json'))).toBe(true);
    fs.writeFileSync(file, JSON.stringify({ ...live, pid: null, resumeAfter: stamp }));
    await waitForExit(stop);
    expect(output).toContain('will stop when the agent next runs it');
    expect(run('--watch', '--after', stamp).exitCode).toBe(3);
  });

  test('--stop between two runs stops the next one', async () => {
    const stamp = '2026-04-08T12:00:00.000Z';
    const { proc } = await watch();
    fs.writeFileSync(path.join(dir, 'log.json'), JSON.stringify({ timestamp: stamp }) + '\n');
    expect(await waitForExit(proc)).toBe(0);
    expect(run('--stop').stdout).toContain('will stop when the agent next runs it');
    const next = run('--watch', '--after', stamp);
    expect(next.exitCode).toBe(3);
    expect(status()).toBeNull();
  });
});

// A sandbox such as Antigravity's gives each command its own pid
// numbering, so two watchers can have the same pid. Faking both the
// namespace and the pid exercises that on any platform.
test.describe('in separate sandboxes', () => {
  const IN_SANDBOX = [
    '-c',
    'import os, runpy, sys\n'
    + 'script, namespace, pid = sys.argv[1:4]\n'
    + 'os.getpid = lambda: int(pid)\n'
    + 'scope = runpy.run_path(script)\n'
    + 'main = scope["main"]\n'
    + 'main.__globals__["PID_NAMESPACE"] = namespace\n'
    + 'sys.exit(main(sys.argv[4:]))\n',
    SCRIPT,
  ];
  let dir: string;
  const running: ChildProcess[] = [];

  const status = () => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, '.watch-status.json'), 'utf8'));
    } catch { return null; }
  };
  const run = (sandbox: string, pid: number, ...args: string[]) =>
    runScript('python3', [...IN_SANDBOX, sandbox, String(pid), ...args, '--directory', dir]);
  /** Start a watch in `sandbox`, and wait until it has published itself. */
  async function watch(sandbox: string, pid: number, ...args: string[]) {
    const proc = spawn(
      'python3',
      [...IN_SANDBOX, sandbox, String(pid), '--watch', ...args, '--directory', dir],
      { stdio: ['ignore', 'pipe', 'pipe'] },
    );
    running.push(proc);
    let output = '';
    proc.stdout!.on('data', (d: Buffer) => { output += d; });
    proc.stderr!.on('data', (d: Buffer) => { output += d; });
    await expect.poll(() => status()?.pidNamespace).toBe(sandbox);
    return { proc, output: () => output };
  }

  test.beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'swis-sandbox-'));
  });
  test.afterEach(() => {
    for (const proc of running.splice(0)) proc.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });

  for (const [name, pid] of [['the same pid', 34], ['a different pid', 35]] as const) {
    test(`--stop stops a watch that has ${name}`, async () => {
      const { proc, output } = await watch('a', 34);
      expect(run('b', pid, '--stop').stdout).toContain('Stopping existing watcher');
      expect(await waitForExit(proc)).toBe(3);
      expect(output()).toContain('Stopping: stop requested');
      expect(fs.readdirSync(dir)).toEqual([]);
    });

    test(`a new watcher takes over from one that has ${name}`, async () => {
      const first = await watch('a', 34);
      const second = await watch('b', pid);
      expect(await waitForExit(first.proc)).toBe(3);
      expect(first.output()).toContain('Stopping: replaced by a new watcher');
      // The outgoing watcher must leave the new one's files alone.
      expect(status()?.pidNamespace).toBe('b');
      expect(fs.readFileSync(path.join(dir, '.watch.pid'), 'utf8').trim()).toBe(String(pid));
      expect(second.proc.exitCode).toBeNull();
    });
  }

  test('a watch replaced by an MCP server removes its pidfile', async () => {
    const { proc, output } = await watch('a', 34);
    const server = {
      sessionStarted: '2030-01-01T00:00:00.000Z', pid: 34, kind: 'server',
      expires: '2030-01-01T00:10:00.000Z',
    };
    // Renamed into place, so that the watch never reads half a file.
    const file = path.join(dir, '.watch-status.json');
    fs.writeFileSync(`${file}.new`, JSON.stringify(server));
    fs.renameSync(`${file}.new`, file);
    expect(await waitForExit(proc)).toBe(3);
    expect(output()).toContain('Stopping: replaced by a new watcher');
    expect(status()).toEqual(server);
    expect(fs.existsSync(path.join(dir, '.watch.pid'))).toBe(false);
  });

  test('--stop reports a capture directory that a sandbox hides', () => {
    fs.rmSync(dir, { recursive: true });
    const { exitCode, stdout, stderr } = run('a', 34, '--stop');
    expect(exitCode).toBe(1);
    expect(stdout).toBe('');
    expect(stderr).toContain('not found');
    expect(stderr).toContain('ran in a sandbox');
  });

  test('--stop asks a live watch whose lease has expired', async () => {
    const { proc } = await watch('a', 34);
    const file = path.join(dir, '.watch-status.json');
    fs.writeFileSync(`${file}.new`,
      JSON.stringify({ ...status(), expires: '2026-01-01T00:00:00.000Z' }));
    fs.renameSync(`${file}.new`, file);
    expect(run('b', 35, '--stop').stdout).toContain('Stopping existing watcher');
    expect(await waitForExit(proc)).toBe(3);
  });

  test('a queued stop leaves no saved pid for a later one to signal', async () => {
    fs.writeFileSync(path.join(dir, 'log.json'),
      '{"timestamp":"2026-04-08T12:00:00.000Z","url":"http://x/"}\n');
    const bystander = spawn('sleep', ['60']);
    running.push(bystander);
    const { proc } = await watch('a', bystander.pid!, '--loop');
    await expect.poll(() => status()?.resumeAfter).toBeTruthy();
    proc.kill('SIGKILL');
    await waitForExit(proc);
    for (let i = 0; i < 2; i++) {
      expect(run('b', 34, '--stop').stdout).toContain('will stop when the agent next runs it');
      expect(fs.existsSync(path.join(dir, '.watch.pid'))).toBe(false);
    }
    expect(bystander.exitCode ?? bystander.signalCode).toBeNull();
  });

  test('a saved pid that is running here too is never signalled', async () => {
    const bystander = spawn('sleep', ['60']);
    running.push(bystander);
    const { proc } = await watch('a', bystander.pid!);
    proc.kill('SIGKILL');
    await waitForExit(proc);
    // Nobody answers the request, so the leftover files are cleared.
    expect(run('b', 34, '--stop').stdout).toContain('No watch to stop');
    expect(fs.readdirSync(dir)).toEqual([]);
    expect(bystander.exitCode ?? bystander.signalCode).toBeNull();
  });
});
