---
name: see-what-i-see-watch
description: Watch in the background for new captures from the SeeWhatISee Chrome extension. Each time a screenshot or HTML snapshot is taken, describe what you see.
---

Watch in the background for new captures from the SeeWhatISee Chrome extension. Each time a screenshot or HTML snapshot is taken, describe what you see.

To look for older captures (the last few, by date or time, by site, or by text), use the `see-what-i-see-history` skill.

**If anything fails, just report it. Don't try to debug or find another solution.**

[[codex-script.template.md]]

[[windows-script.template.md]]

## Starting the watch

Do this once, when the user asks to start watching. If you're here because a message from the watcher arrived, skip to the section for that message.

1. **Start the watcher.** Run `scripts/watch.sh` with a short `yield_time_ms` (3000). [[codex-escalate.template.md]]
   - It keeps running in a background terminal. It replaces any previous watcher by itself.
   - If the user asked to resume the watch, add `--resume`. It continues the last watch, starting with any captures taken since it ended. (If the last watch was stopped on request, `--resume` starts a new watch.)
   - It stops after 2 hours without captures. If the user asked for a different idle limit, add `--idle-minutes <minutes>`.
   - If it exits right away, report the error and stop.

2. **Tell the user you're watching, and end your turn.** Mention that the watch can keep running after they close Codex, and that `$see-what-i-see-stop` or the extension's Capture page stops it. Don't wait for output, poll the terminal or sleep. The watcher sends each capture to this session as a new message, which starts a new turn for you.

If the user gave instructions along with the request to watch, apply them to each capture.

## When a capture message arrives

Each message starts with `New SeeWhatISee capture` and carries one JSON record. Process the record as described below, then end your turn. The watcher is still running, so don't start it again or check on it.

The watcher also prints the same records in its terminal. Ignore that copy.

## When the idle limit message arrives

The message starts with `SeeWhatISee watch reached its idle limit`. The watcher has exited, but it can't see whether the user has been sending you messages, so check that first:

- **If the user sent a message since the watcher last started or sent a capture**, the session isn't idle. Start the watcher again the same way, adding `--resume` and any `--idle-minutes` you used before. Then end your turn without telling the user.
- **Otherwise**, don't start it again. Tell the user:

  > The watch stopped after 2 hours without activity. To start it again, ask me to resume the watch, which includes any captures taken since it stopped, or use `$see-what-i-see-watch` to watch for new captures only.

  If the idle limit wasn't 2 hours, give the actual limit.

## Process each snapshot

1. [[json-record.template.md]]

2. [[process.template.md]]
