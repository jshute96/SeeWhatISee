import { test, expect } from '@playwright/test';
import { spawnSync } from 'node:child_process';
import { SCRIPT, scriptCommand } from '../fixtures/run-script';

// SeeWhatISee.py refuses nonsense flag combinations rather than
// silently no-op'ing them. These tests pin that behavior so a
// regression doesn't leak past the type system into a confused user
// session ("I passed --after but nothing came out!").

function run(args: string[]): { stdout: string; stderr: string; exitCode: number } {
  const result = spawnSync(...scriptCommand(SCRIPT, args), {
    timeout: 5_000,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return {
    stdout: (result.stdout as string) ?? '',
    stderr: (result.stderr as string) ?? '',
    exitCode: result.status ?? 1,
  };
}

test.describe('SeeWhatISee.py flag-combo validation', () => {
  test('--get-latest --after errors out', () => {
    const r = run(['--get-latest', '--after', '2026-01-01T00:00:00.000Z']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--after only applies with --watch');
  });

  test('--get-latest --loop errors out', () => {
    const r = run(['--get-latest', '--loop']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--loop only applies with --watch');
  });

  test('--resume errors out where it cannot apply', () => {
    for (const [args, message] of [
      [['--get-latest', '--resume'], '--resume only applies with --watch'],
      [['--watch', '--resume', '--after', '2026-01-01T00:00:00.000Z'], 'mutually exclusive'],
      [['--watch', '--resume', '--no-lockfiles'], 'cannot be combined with --no-lockfiles'],
    ] as const) {
      const r = run([...args]);
      expect(r.exitCode).toBe(2);
      expect(r.stderr).toContain(message);
    }
  });

  test('--get-latest --catch-up-one errors out', () => {
    const r = run(['--get-latest', '--catch-up-one']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--catch-up-one only applies with --watch');
  });

  // No explicit action defaults to --get-latest; the same error must fire
  // when watch-only flags are passed without selecting an action.
  test('bare --after (no action) errors out', () => {
    const r = run(['--after', '2026-01-01T00:00:00.000Z']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--after only applies with --watch');
  });

  test('--stop --after errors out (--stop is not a watch action)', () => {
    const r = run(['--stop', '--after', '2026-01-01T00:00:00.000Z']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--after only applies with --watch');
  });

  test('--stop --loop errors out (--stop is not a watch action)', () => {
    const r = run(['--stop', '--loop']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--loop only applies with --watch');
  });

  test('--stop --catch-up-one errors out (--stop is not a watch action)', () => {
    const r = run(['--stop', '--catch-up-one']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--catch-up-one only applies with --watch');
  });

  test('--get-latest --no-lockfiles errors out', () => {
    const r = run(['--get-latest', '--no-lockfiles']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--no-lockfiles only applies with --watch');
  });

  // The stop protocol used to be opt-in. Wrappers from an already
  // installed bundle still pass the old flag, so it stays accepted.
  // That it still turns the protocol on is covered in script-watch.
  test('--get-latest --pid-lockfile is accepted', () => {
    const r = run(['--get-latest', '--pid-lockfile', '--directory', '/nonexistent']);
    expect(r.stderr).not.toContain('Unknown option');
  });

  test('--no-lockfiles rejects an inline value', () => {
    const r = run(['--watch', '--no-lockfiles=1']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--no-lockfiles takes no value');
  });

  test('--watch --catch-up-one --loop errors as mutually exclusive', () => {
    const r = run(['--watch', '--catch-up-one', '--loop']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain(
      '--catch-up-one and --loop are mutually exclusive',
    );
  });

  test('--codex-queue without --loop errors out', () => {
    const r = run(['--watch', '--codex-queue']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--codex-queue only applies with --watch --loop');
  });

  test('--idle-minutes without --loop errors out', () => {
    const r = run(['--watch', '--idle-minutes', '5']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('--idle-minutes only applies with --watch --loop');
  });

  for (const minutes of ['0', '-1', 'soon']) {
    test(`--idle-minutes ${minutes} errors out`, () => {
      const r = run(['--watch', '--loop', '--idle-minutes', minutes]);
      expect(r.exitCode).toBe(2);
      expect(r.stderr).toContain('--idle-minutes needs a positive number');
    });
  }

  // Unknown flags exit 2 and print the usage block.
  test('unknown option errors with usage', () => {
    const r = run(['--bogus']);
    expect(r.exitCode).toBe(2);
    expect(r.stderr).toContain('Unknown option: --bogus');
    expect(r.stderr).toContain('Usage:');
  });

  // --help wins over any action / option, even contradictory ones.
  test('--help short-circuits past validation', () => {
    const r = run(['--get-latest', '--after', 'X', '--help']);
    expect(r.exitCode).toBe(0);
    expect(r.stdout).toContain('Usage:');
    // The help layout has a dedicated `Options for --watch:` section.
    expect(r.stdout).toContain('Options for --watch:');
  });
});
