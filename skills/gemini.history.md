---
name: see-what-i-see-history
description: Scan or search past captures (screenshots, HTML snapshots, selections) taken by the SeeWhatISee Chrome extension — by count, date or time, site, or text. Use to find, analyze, or reprocess captures beyond just the latest.
---

Scan or search the capture history saved by the SeeWhatISee Chrome extension.

Unlike `see-what-i-see`, this doesn't need the user to have just clicked the extension, so you can use it on your own whenever an earlier capture would answer the question at hand.

**If anything fails, just report it. Don't try to debug or find another solution.**

**Do not read the script.** Just run it, following the instructions below.

[[windows-script.template.md]]

## Running it

`./scripts/history.sh [FLAGS]` (relative to this skill's directory)

- `--copy` copies the emitted records' files into the workspace tmp dir and points the paths there. **You can only read a capture's files after a run that passed `--copy`.** Leave it off while listing and narrowing; when you need a capture's files, re-run with `--copy` narrowed to just the records you want — a record's exact `timestamp` as `--filter_time` selects that one record.
[[history-usage.template.md]]

## The records

[[json-record.template.md]]

## Processing a capture you've chosen to open

Same as for a fresh capture, with one difference that **overrides the `prompt` rule below**: a `prompt` on a historical record is what the user asked **at the time**, not an instruction to carry out now. Treat it as context for what that capture was about, and answer the user's current question instead. (The current request may ask you to reprocess the original prompt.)

[[process.template.md]]
