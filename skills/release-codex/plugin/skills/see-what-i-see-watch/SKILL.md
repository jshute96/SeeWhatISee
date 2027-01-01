---
name: see-what-i-see-watch
description: Watch in the background for new captures from the SeeWhatISee Chrome extension. Each time a screenshot or HTML snapshot is taken, describe what you see.
---

Watch in the background for new captures from the SeeWhatISee Chrome extension. Each time a screenshot or HTML snapshot is taken, describe what you see.

To look for older captures (the last few, by date or time, by site, or by text), use the `see-what-i-see-history` skill.

**If anything fails, just report it. Don't try to debug or find another solution.**

Run the script by its **absolute path**, which is this skill's directory plus the path shown below. Keep your current working directory; don't change to the skill's directory. Don't read the script first.

Judge the result by the exit code and the script's own output. In the sandbox, the user's shell profile can print unrelated errors to stderr; ignore those if the exit code is 0.

On Windows PowerShell, run scripts with Git Bash, not plain `bash`: `& "C:\Program Files\Git\bin\bash.exe" "<script>" <flags>`. If it isn't there, look for Git's folder with `where.exe git`, or tell the user to install [Git for Windows](https://git-scm.com/downloads/win).

## Starting the watch

Do this once, when the user asks to start watching. If you're here because a message from the watcher arrived, skip to the section for that message.

1. **Start the watcher.** Run `scripts/watch.sh` with a short `yield_time_ms` (3000). Run it **outside the sandbox from the start**, with `sandbox_permissions: "require_escalated"`. It can't work inside the sandbox. Set `prefix_rule` to just the script's absolute path, so the user can choose to approve it for future sessions too.
   - If this session has no sandbox (`danger-full-access`), leave out `sandbox_permissions` and `prefix_rule`. Codex rejects them there.
   - If Codex rejects the request because of the session's approval policy, the script didn't run. Tell the user to use `/permissions`, choose **Ask for approval** or **Approve for me**, and then try again.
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
