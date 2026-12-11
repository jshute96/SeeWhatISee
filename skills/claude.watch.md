---
name: see-what-i-see-watch
description: Start a background loop that watches for new captures from the SeeWhatISee Chrome extension. Each time a screenshot or HTML snapshot is taken, describe what you see and start watching for the next one.
allowed-tools: "Monitor,Bash(${CLAUDE_SKILL_DIR}/scripts/watch.sh:*),Read(~/Downloads/SeeWhatISee/**)"
---

Start a background loop that watches for new captures from the SeeWhatISee Chrome extension. Each time a screenshot or HTML snapshot is taken, describe what you see and start watching for the next one.

To look for older captures (the last few, by date or time, by site, or by text), use the `see-what-i-see-history` skill.

**If you get any failures, just report them. Don't try to find other solutions.**

## Getting snapshots in a loop

1. **Start the watcher.** Use the `Monitor` tool with:
   - `command`: `${CLAUDE_SKILL_DIR}/scripts/watch.sh`
   - `timeout_ms`: `1800000` (30 minutes, the longest allowed)
   - `description`: `see-what-i-see-watch`

   Each line of stdout from the script is one capture record, delivered as its own notification. (`watch.sh` replaces any previous watcher itself, so no manual guard is needed.)

   On Windows, put double quotes around the script path. If you have no `Monitor` tool there, tell the user to install [Git for Windows](https://git-scm.com/downloads/win), and stop.

2. **Process each notification as it arrives.** Each notification carries one JSON record — process it as described in the section below.

3. **When the monitor expires** (it reached its time limit), start it again the same way, without telling the user. Add `--after <timestamp of the last record you received>` to the command, so captures taken in between aren't missed. Leave `--after` out if you haven't received any. Keep doing this until the watch is stopped.

4. **When the monitor reports the script exited by itself:** Tell the user the watcher stopped and do NOT restart. **Exit 0** means it was stopped on request — a `Stopping: ...` line says whether that was a stop request or another watcher taking over. **Non-zero** means it was killed or errored.

## Process each snapshot

1. [[json-record.template.md]]

2. [[process.template.md]]
