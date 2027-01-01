---
name: see-what-i-see-watch
description: Watch for new captures from the SeeWhatISee Chrome extension. Each time a screenshot or HTML snapshot is taken, describe what you see and start watching for the next one.
---

Watch for new captures from the SeeWhatISee Chrome extension. Each time a capture arrives, process it as described below, then watch for the next one. Keep looping until the user tells you to stop, or until a failure.

To look for older captures (the last few, by date or time, by site, or by text), use the `see-what-i-see-history` skill.

**If anything fails, do not try to debug or fix anything. Just report the failure.** (One exception below for sandbox errors.)

**Do not read the scripts.** Pick the appropriate one and run it.

[[windows-script.template.md]]

## Getting captures in a loop

**If a script exits with an error that mentions a sandbox,** run the same command again outside the sandbox. Start all later runs outside the sandbox too. This doesn't count as the watch stopping.

Pick the approach that fits your tool. It comes down to two independent questions:

- Can your tool **stream** a long-running command's output, reading each line as it's printed?
- Can your tool run a command in the **background** and wake you when it produces output or exits?

### If your tool can stream output — streaming watcher

1. **Start the watcher.** Run `./scripts/watch.sh` (relative to this skill's directory) and leave it running. It prints one capture record per line as each capture arrives, and runs until stopped. `/see-what-i-see-stop` ends it, and starting another watcher replaces it.
   - Run it in the **background** if your tool supports that, so you stay responsive to the user while it waits.
2. **Process each line as it arrives** — each line of stdout is one JSON record (see below).
3. **When the watcher exits:** tell the user it stopped and do NOT restart. **Exit 0** means it was stopped on request — stderr says whether that was a stop request or another watcher taking over. **Non-zero** means it was killed or errored.

### Otherwise — single-shot watcher, run in a loop

Each run of `./scripts/watch-once.sh` (no timeout) blocks until the next capture, prints one JSON record, then exits — so you re-run it once per capture.

1. Run `./scripts/watch-once.sh` and wait for it to finish. It prints one JSON record.
2. Process that record (see below).
3. Run `./scripts/watch-once.sh --after <timestamp of that record>` and repeat from step 2.

**Foreground or background:** if your tool can run a command in the background and wake you when it finishes, launch each run in the background — you stay responsive to the user between captures and pick up step 2 when it completes. Otherwise run it in the foreground, which blocks the conversation until each capture arrives.

Always pass `--after <timestamp of the last record you processed>` on the follow-up runs. That makes each run emit the single next capture after that timestamp — returning immediately if one was already waiting.

**On a non-zero exit:** tell the user the watch stopped and do NOT restart. Exit **3** means it was stopped on request, with the reason on stderr; any other non-zero means it was killed or errored.

## Process each snapshot

1. [[json-record.template.md]]

2. [[process.template.md]]
