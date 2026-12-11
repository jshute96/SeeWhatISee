// Starting the skill scripts from a test on any platform, and matching
// the paths they print.

import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const WINDOWS = process.platform === 'win32';

/** True where removing a file's read permission doesn't stop reads. */
export const NO_FILE_MODES = WINDOWS || process.getuid?.() === 0;

/** The Python backend. Not `scripts/`, which Windows can check out without symlinks. */
export const SCRIPT = fileURLToPath(
  new URL('../../skills/SeeWhatISee.py', import.meta.url));

/**
 * The command and arguments that start `script`, to spread into `spawn`
 * or `spawnSync`. Windows can't start a `.py` or `.sh` file directly:
 * one needs Python, and the other Git Bash by its full path, since
 * plain `bash` can be the WSL one.
 */
export function scriptCommand(
  script: string, args: readonly string[],
): [command: string, args: string[]] {
  if (WINDOWS && script.endsWith('.sh')) {
    return ['C:\\Program Files\\Git\\bin\\bash.exe', [script, ...args]];
  }
  if (WINDOWS && script.endsWith('.py')) return ['python3', [script, ...args]];
  return [script, [...args]];
}

/**
 * `path.join`, as the result appears inside a line of JSON: Windows
 * separators are escaped there.
 */
export function jsonPath(...parts: string[]): string {
  return JSON.stringify(path.join(...parts)).slice(1, -1);
}

/** Environment variables that make `dir` the home directory. */
export function homeEnv(dir: string): Record<string, string> {
  return { HOME: dir, USERPROFILE: dir };
}
