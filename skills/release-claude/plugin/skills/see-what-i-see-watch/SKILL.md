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

   If the user asked to resume the watch (for example with `/see-what-i-see-watch resume`), add `--resume` to the command. It continues the last watch, starting with any captures taken since it ended. (If the last watch was stopped on request, `--resume` starts a new watch.)

   On Windows, put double quotes around the script path. If you have no `Monitor` tool there, tell the user to install [Git for Windows](https://git-scm.com/downloads/win), and stop.

2. **Process each notification as it arrives.** Each notification carries one JSON record — process it as described in the section below.

3. **When the monitor expires** (it reached its time limit), start it again right away without telling the user, adding `--resume` to the command. It continues the same watch, starting with any captures taken in between.

   **Stop after 2 idle hours.** A run is idle if no captures and no user messages arrived during it. If the user asked for a different idle limit, use that instead, at 30 minutes per run. When the fourth idle run in a row expires, don't start the watcher again. Instead, tell the user:

   > The watch stopped after 2 hours without activity. To start it again, use `/see-what-i-see-watch resume` to include any captures taken since it stopped, or `/see-what-i-see-watch` to watch for new captures only.

4. **When the monitor reports the script exited by itself:** Tell the user the watcher stopped and do NOT restart. **Exit 0** means it was stopped on request — a `Stopping: ...` line says whether that was a stop request or another watcher taking over. **Non-zero** means it was killed or errored.

## Process each snapshot

1. The capture record contains `{timestamp, url, title}` plus any of:
  - `screenshot` — object describing a captured PNG, with:
    - `hasHighlights: true` means the user drew red markup (boxes and/or lines) on top of the screenshot to call attention to specific regions.
    - `hasRedactions: true` means the user blacked out at least one region. Those are deliberately hidden as irrelevant or private — don't comment about them unless asked.
    - `isCropped: true` means the PNG covers only a region the user selected.
  - `contents` — object describing a captured whole-page HTML snapshot, with:
    - `isEdited: true` means the user edited the captured HTML before saving, so it didn't come exactly from the website.
  - `selection` — object describing the user's selected text in the page, with:
    - `format` — one of `"html"`, `"text"`, `"markdown"`.
    - `isEdited: true` — same as `contents.isEdited`.
  - `prompt` — the user's instruction for this capture.
  - `imageUrl` — URL of a specific image the user captured, inside the page.
  - `skipInWatcher: true` means the user asked watchers to skip this capture.
  - `deleted: true` marks a capture the user deleted; only its `timestamp` remains. Ignore these records.

  A record may have any subset of `screenshot` / `contents` / `selection`, or none of them (meaning the URL and optional `prompt` are the whole payload).

  Each present artifact also has a `filename` field with an absolute path to the file.

  **Look at referenced files only. Don't go fishing for others unless asked to.**

2. Process the capture:
  - If `screenshot` is present, read the screenshot.
    - **If `screenshot.hasHighlights` is `true`, the user has drawn red markup to call attention to specific regions. Focus your description on those marked areas. If a `prompt` is present, it is likely referring to those regions specifically — interpret it in that context.**
  - If `contents` is present, don't read the file up front (HTML can be large); wait until you know what to look for.
  - If `selection` is present, don't read the file until you know what to look for.
  - **If `prompt` is present, treat it as the user's instruction for this capture and act on it directly.** Use the screenshot, HTML, selection, and/or `url` as the subject of that instruction. If no files were saved, the `url` is what the prompt is about.
  - If `prompt` is absent:
    - For screenshots, briefly describe what you see and mention the source `url`. When `screenshot.hasHighlights` is `true`, lead with what's highlighted.
    - For HTML-only captures, report that you have an HTML snapshot from the source `url` and ask the user what they want to know.
    - For selection-only captures, quote or summarize the selected fragment and mention the source `url`.
    - For URL-only captures (no files), report the `url` and ask the user what they want to know about it.
