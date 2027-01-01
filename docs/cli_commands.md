# CLI commands

The extension writes captures to disk; agent CLIs (Claude Code, Gemini
CLI, Google Antigravity, Codex) read them via slash commands. This doc covers:

- what each command does,
- how the clients' versions differ,
- the shell wrappers that back them, and
- the unified `SeeWhatISee.py` backend they all wrap.

## Commands at a glance

| Command                      | Claude Code | Gemini CLI | Antigravity | Codex | One-shot or loop |
|------------------------------|-------------|------------|-------------|-------|------------------|
| `/see-what-i-see`            | ✓           | ✓          | ✓           | ✓     | one-shot         |
| `/see-what-i-see-watch`      | ✓ (async background) | ✓ (foreground loop) | ✓ (backgrounded single-shot loop) | ✓ (async background) | loop |
| `/see-what-i-see-stop`       | ✓           | ✓          | ✓           | ✓     | one-shot         |
| `see-what-i-see-history`     | ✓           | ✓          | ✓           | ✓     | one-shot         |

In Codex, skills start with `$` instead of `/`.

`see-what-i-see-history` is written without a slash because it isn't a
hand-invoked command in the way the others are — the agent reaches for
it on its own (it's still invokable by name).

Every client's `/see-what-i-see` and `/see-what-i-see-watch` uses the
same JSON record schema, shares the same canonical "process each
snapshot" block in its prompt, and honors the same `prompt`
field on the record. See
[Skill prompts](#skill-prompts) below.

## `/see-what-i-see` — describe the latest capture

- **What it does.** Reads the last record in `log.json`, reads any
  referenced files (screenshot, HTML snapshot, selection), and
  describes what it sees. If the record carries a user `prompt`,
  the agent follows that instead of freestyle describing.
- **When to use it.** On demand, after you've clicked the
  extension. Never autonomously — the agent doesn't know when you've
  taken a capture.

### Claude Code

- Backed by `skills/release-claude/plugin/skills/see-what-i-see/scripts/get-latest.sh`,
  a thin wrapper that runs `SeeWhatISee.py --get-latest`.
- The unified script takes the last record in `log.json` and
  rewrites the `screenshot` / `contents` / `selection` filenames to
  absolute paths under `$DIR`.
- Claude reads referenced files in place from `$DIR` — no copy
  needed.

### Gemini CLI

- Backed by `skills/release-gemini/skills/see-what-i-see/scripts/copy-last-snapshot.sh`,
  a thin wrapper that runs `SeeWhatISee.py --gemini --get-latest --copy`.
- `--gemini` enables `--copy`, which is `--copy-to-dir` with the
  workspace-specific tmp dir (`gemini_copy_dir()`).
- `--copy-to-dir` triggers the unified script to copy referenced
  files from the source dir into the tmp dir before emitting, so
  the rewritten paths point into `$TARGET_DIR` (where Gemini can
  read them).
- Copy is required because Gemini's sandbox restricts file reads
  to the active workspace's tmp dir; it can't read
  `~/Downloads/SeeWhatISee/` directly.
- The `see-what-i-see-xtract` alias skill ships a one-line wrapper
  at `.../see-what-i-see-xtract/scripts/copy-last-snapshot.sh` that
  `exec`s this same wrapper via `../../see-what-i-see/scripts/...`,
  so there's only one implementation.

### Antigravity

- Backed by `skills/release-antigravity/skills/see-what-i-see/scripts/get-latest.sh`,
  a thin wrapper that runs `SeeWhatISee.py --get-latest` — the same
  in-place form Claude uses.
- Antigravity reads the referenced files at their real paths under
  `$DIR`, so no copy step is needed. See
  [antigravity-plugin.md](antigravity-plugin.md).

### Codex

- Runs `get-latest.sh` inside Codex's sandbox, which can read the files
  in place. See [codex-plugin.md](codex-plugin.md).

## `/see-what-i-see-watch` — keep describing new captures

- **What it does.** Blocks until a new capture arrives, describes
  it, then blocks again for the next. Doesn't return to the user
  until they interrupt.
- **When to use it.** You're iterating on a page and want each
  click to get a description without re-invoking the slash command.
- **`--after` catch-up (the single-shot loops).** Gemini's and
  Antigravity's loops avoid skipping captures that arrived while the
  agent was processing the previous one: each iteration passes the
  just-processed record's `timestamp` as `--after <ts>` on the next
  invocation, which checks `log.json` for unseen records before
  blocking. Claude's `Monitor`-backed watcher streams records without
  relaunching for each one. It is relaunched with `--resume` instead
  when the monitor reaches its time limit.
- **`--after` is a cursor, not a time comparison.** It locates the
  record carrying that exact `timestamp` and emits whatever follows
  it in log order.
  - The extension keeps timestamps unique within `log.json` for this
    (see [`architecture.md`](architecture.md#record-shapes-by-trigger)),
    so the cursor normally names exactly one record.
  - Where that doesn't hold — e.g. a hand-edited log — the cursor lands
    on the *last* record carrying the timestamp. Resuming after the first
    would replay the rest of the run on every call and never advance.
  - A timestamp that isn't in `log.json` (typically aged out into a
    history file) warns and falls through to plain watching.
- **Paused captures are stepped over.** A record carrying
  `skipInWatcher` (the Capture page's Pause button) is never emitted:
  the cursor advances past it and the run keeps waiting, so a
  single-shot iteration doesn't end on one. See
  [`watch-protocol.md` → Pausing](watch-protocol.md#pausing--captures-a-watcher-passes-over).
- **Deleted captures are stepped over too.** A `deleted` tombstone (the
  History page's Delete button leaves one in place of the record) is
  never emitted by any action — not the watch loop, `--after` catch-up,
  `--get-latest`, or the history listing — but `--after` its timestamp
  still resumes from its place, which is what it is for. See
  [`log-consistency.md` → Deleting a capture](log-consistency.md#deleting-a-capture).
- **The poll loop carries the same cursor.** It wakes on an mtime
  change and emits every line past the last one it emitted.
  - Shift-clicking Capture writes several records well inside one
    0.5s poll, and `log.json` is rewritten whole each time, so a poll
    routinely sees a file that grew by more than one record.
  - The cursor is the raw line, and only a line that parsed becomes
    one. A line read mid-rewrite is still handed over, but by the next
    poll it is complete and no longer matches itself.
  - A cursor that isn't in the log resumes from the newest record. It
    can't have aged into a history file — `log.json` holds at least 50
    records — so it means the log was rewritten from elsewhere.
  - Once mode (no `--loop`) emits the *oldest* unseen record and exits,
    leaving the rest for the next invocation — which picks them up
    because it passes `--after <last ts>`. A bare re-invocation re-seeds
    the cursor from the log's last line and skips the middle.

### Claude Code (Monitor + streaming loop)

- Backed by `skills/release-claude/plugin/skills/see-what-i-see-watch/scripts/watch.sh`,
  a thin wrapper that runs `SeeWhatISee.py --watch --loop`.
- Claude Code's `Monitor` tool runs a long-lived process and
  delivers each stdout line as its own notification. The skill
  launches `watch.sh` via `Monitor`; the `--loop` flag keeps
  `SeeWhatISee.py` emitting one JSON record per capture without
  exiting, so the agent gets a notification per capture without
  relaunching the watcher.
- `Monitor` ends every command after at most 30 minutes and notifies the
  agent. The skill tells it to start the watcher again with `--resume`.
  - That first emits any captures taken in between.
  - The script keeps the place itself, in `.watch-status.json`, so it
    works even if the agent hasn't received a capture to name in
    `--after`.
- The skill tells the agent to stop restarting after 2 idle hours (four
  30-minute runs in a row with no captures or user messages).
  - Each restart adds to the session history and uses tokens, so an
    abandoned session shouldn't restart forever.
  - The agent does the counting. `watch.sh` passes no `--idle-minutes`.
  - The killed run leaves its place in `.watch-status.json`, so
    `/see-what-i-see-watch resume` can continue it later, starting with
    the captures taken since. Without `resume`, a new watch starts and
    skips those.
- The watcher publishes `.watch-status.json` (and the deprecated
  `.watch.pid`) so a second invocation takes the slot from the first.
  `/see-what-i-see-stop` runs the
  dedicated `stop.sh` wrapper (sibling skill, which `exec`s
  `SeeWhatISee.py --stop`) to stop it; the previous `Monitor`
  observes the script exit and notifies the agent that the watcher
  stopped. Both ask by signal, and a `--loop` watcher answers by
  exiting 0.
- Such a watcher also exits when `watch-stop.json` appears in that
  directory, which is how the extension's Capture page shows a running
  watcher and stops it. See [watch-protocol.md](watch-protocol.md).

### Gemini CLI (foreground loop)

- Backed by `skills/release-gemini/skills/see-what-i-see-watch/scripts/watch-and-copy.sh`,
  a thin wrapper that runs
  `SeeWhatISee.py --gemini --watch --catch-up-one --copy`.
- Gemini CLI has no async background worker with a completion
  callback, so the loop is built agent-side: each iteration runs
  `watch-and-copy.sh` synchronously, which blocks until there's
  something to emit, copies files, prints one record, and exits.
  The agent then re-invokes with `--after <ts>`.
- `--catch-up-one` constrains `--after` catch-up to a single record
  per invocation (unlike Claude's multi-record default), because the
  agent processes one record per tool call. Multiple pending
  captures are drained by successive iterations.
- The watcher publishes the watch *session*, which spans the gaps
  between iterations as well as the iterations themselves: it shows up
  on the Capture page and can be stopped from there or with
  `/see-what-i-see-stop` even while the agent is busy with the capture
  it was just handed. A stop landing in a gap is answered by the next
  iteration, on entry — see [watch-protocol.md](watch-protocol.md).
- The gap stays published for 5 minutes, which is how long an agent's
  turn may take before the watch stops advertising itself.
- A stopped iteration exits non-zero — 3 when the stop was asked for
  (Capture page, `--stop`, or a replacement watcher), something else
  when it was killed or errored — and the skill tells the agent not to
  re-invoke after a non-zero exit. Interrupting the blocked tool call,
  or just telling the agent to stop, still works too.

### Antigravity (backgrounded single-shot loop)

- Backed by `skills/release-antigravity/skills/see-what-i-see-watch/scripts/watch-once.sh`,
  a thin wrapper that `exec`s
  `SeeWhatISee.py --watch --catch-up-one`.
- Same agent-side loop as Gemini's — one record per run, re-invoked
  with `--after <ts>` — but without `--copy-to-dir`: Antigravity reads
  the capture files at their real paths.
- Antigravity runs the script in the background, so the conversation
  stays live while a run waits. The output is still one record per run,
  so the agent still drives the loop.
- The bundle ships no streaming `watch.sh`. Offering both made agents
  read the scripts to choose between them; see
  [antigravity-plugin.md](antigravity-plugin.md).

### Codex (background watcher that messages the session)

- Backed by `skills/release-codex/plugin/skills/see-what-i-see-watch/scripts/watch.sh`,
  which runs
  `SeeWhatISee.py --watch --loop --codex-queue --idle-minutes 120`.
- It streams like Claude's watcher, but Codex doesn't notice output from
  a background command. `--codex-queue` also sends each record with
  `codex queue`, which wakes the session.
- `--idle-minutes` ends the watch after 2 hours without captures. The
  script sends the session a message, and the agent resumes the watch if
  the user has been active.
- It has to run outside Codex's sandbox. See
  [codex-plugin.md](codex-plugin.md#the-watch-loop).

## Reading the capture history (`--all` / `--limit`)

The backend actions for anything beyond the latest capture. The
`see-what-i-see-history` skill (below) is what drives them.

- **What they read.** The whole history, not just `log.json`: the
  extension keeps recent captures there and flushes older batches to
  `history-<timestamp>.json` history files beside it (see
  [History page](history-page.md)). The history index,
  `history-files.json`, lists them too, and its entries that exist
  are read along with what the directory scan finds. They can be in
  a subdirectory or have names of their own.
- **Order.** History files oldest first, then `log.json` — one JSONL record
  per line, capture order, same path rewriting (and `--copy-to-dir` /
  `--print_selection` handling) as `--get-latest`.
  - History files sort by name because each is named for the moment it
    was written, using the zero-padded stamp capture filenames use. The
    stamp is fixed-width, so every name is `history-<stamp>.json` and a
    plain sort is write order — which is the order the records are in.
    The stamp comes from the clock, not from a record inside the file:
    a record's timestamp is pinned when the capture is taken, so it
    can be older than one already in an earlier file.
  - The sort is on the file's own name, not its path, so a history
    file in a subdirectory takes its place by stamp.
- **Reading only what's needed.** `--limit N` walks the files from the
  newest end and stops as soon as it has N matches, so it never opens
  history files it wouldn't emit from. `--all` reads everything, by
  definition.
- **A missing capture directory is an error**, as for `--get-latest` and
  `--stop`. Otherwise an agent whose sandbox hides the directory would
  take the empty output for an empty history.
- **Actions.**
  - `--all` — every record.
  - `--limit N` — the N most recent records, still emitted oldest
    first. `--limit 1` is `--get-latest`, except when `log.json` holds
    no records — then `--get-latest` errors while `--limit 1` falls
    back to the newest record in a history file.
  - The two are mutually exclusive, and neither combines with
    `--get-latest` — that would emit the newest record twice, under two
    different empty-history rules.
- **Empty history.** No output, exit 0 — where `--get-latest` errors.
  A listing that finds nothing is a legitimate answer; "describe the
  latest capture" with no captures is not.

### Filters

They apply before `--limit` counts, so `--limit N` means "N most recent
*matching*".

- `--search "words"` — every whitespace-separated word must appear in
  the record's url, title, or prompt (case-insensitive, any field, any
  order). Same rule as the History page's search box, so the two agree
  on what a query means.
- `--filter_site "str"` — substring match against the host of the
  record's url, including any `:port`. Only `http(s)` urls have a host,
  so `file://` / `chrome://` captures never match.
- `--filter_time SPAN` — the capture's `timestamp` falls inside SPAN.
  See [Time spans](#time-spans) below.
- Any of them with neither `--all` nor `--limit` means `--limit 10`. A
  bare search is an interactive "what did I capture about X" question,
  and a whole history of matches is rarely the wanted answer; `--all`
  opts out of the cap.
- An empty or whitespace-only value is an error (exit 2), not a filter
  that matches everything — an agent interpolating an empty query
  would otherwise get a clean exit that reads as "no captures".
- None of them dedupe, where the History page renders through
  `dedupeRecords()`. Every save has its own timestamp, so the only
  duplicate either side can see is a record that landed in a history file
  while the matching `log.json` write was lost — here it appears
  twice, and costs `--limit N` a slot.
- They scope the listing only. Combined with `--watch`, every record
  that arrives afterwards is emitted regardless — a watcher that
  silently dropped the capture the user just took would look broken.

### Time spans

`--filter_time` takes a span, never an instant.

- **A point names a unit, and matches all of it.** `2026-04` is April;
  `2026-04-08 20` is that hour; a full `2026-04-08T20:30:12.345` is that
  millisecond. So a value pasted from a record's `timestamp` matches
  that record, and a shorter one widens the window.
- **Ranges use `..`,** inclusive of both endpoints' whole units:
  `2026-04..2026-05` is April *and* May. Either end may be omitted for
  an open range (`2026-04-08..`, `..2026-03`).
  - `-` and `:` can't serve as the separator because both occur inside
    the values. In `2026-04-08T20:30..2026-04-08T21:00` a `:` separator
    would sit between two digits exactly like the one in `20:30`, with
    nothing to distinguish them. `.` appears only before fractional
    seconds, and never doubled.
- **Accepted forms.** `YYYY`, `-MM`, `-DD`, then a time after a `t` or
  a space, cut off at any component. Leading zeros are optional, and
  `t` / `z` are case-insensitive.
  - Spacing is forgiving: a run of spaces reads as one, and spaces
    around `..` or at either end of the value are ignored.
  - The compact stamp capture filenames carry is accepted too —
    `screenshot-20260822-132959-259.png` → `20260822-132959-259`.
    - It truncates from the right like the other forms: `20260822-13`
      is that hour, `202608` that month. Shapes no filename can
      produce, like `20260822-13-259`, are rejected.
    - Its fixed-width fields run together, which is what tells it from
      the dashed forms: a leading digit run longer than four can only
      be this (`YYYYMM`, six digits, is the shortest).
    - Filenames stamp local time (see [Save directory + capture
      log](architecture.md#save-directory--capture-log)),
      which is the default anyway; a trailing `z` still overrides.
  - A time alone means today: `14:30`, or `14:` for that whole hour. The
    colon is what marks it as a time — a bare `3` is rejected rather
    than guessed at, and a bare `1430` is read as the *year* 1430.
  - `today` and `yesterday` are accepted, with an optional time
    (`yesterday 14:30`).

#### Time zones

- **Local unless the value ends in `z`,** which means UTC. Records store
  UTC (`CaptureRecord.timestamp` is ISO 8601 `Z`), but the History page
  renders local time, so a date the user names is the local one they saw
  there. `2026-04-08z` asks for the UTC day instead.
- A copied `2026-04-08T20:30:12.345Z` therefore needs no special case —
  its trailing `Z` already says UTC.
- `today` / `yesterday` and bare times resolve against "now" in whichever
  zone the value asks for, so `14:z` is the 14:00 UTC hour of today's
  UTC date.
- **Daylight saving falls out of the comparison.** Spans are matched as
  wall-clock readings in the requested zone rather than as converted
  instants, so a local date is simply every instant that reads as that
  date.
  - A transition day is 23 or 25 hours long, as the zone requires.
  - An hour that runs twice matches both times.
  - An hour that never happened (`2026-03-08 02` in New York) matches
    nothing, rather than silently resolving to a neighboring hour.
- **Mixed-zone ranges are an error.** One end marked `z` and the other
  not is far more often a forgotten suffix than a deliberate mix, and it
  would silently shift one edge of the window by the zone offset.
- Malformed spans fail at startup (exit 2), not as an empty listing.

### Reading the records

- Every line goes through `json.loads`, so fields are read from the
  parsed record rather than matched in raw text. Search terms
  containing quotes, backslashes, or escaped characters behave like any
  other text, and case-folding is Unicode-aware — the same as the
  History page's `toLowerCase()`.
- A line that isn't a JSON object is skipped, the same leniency
  `parseLogText` applies on the extension side: these files live in the
  user's Downloads folder and can be hand-edited, truncated mid-write,
  or concatenated. Losing one row beats losing the file.
- Emitted records are re-serialized compactly, so surrounding
  whitespace and stray carriage returns from a hand-edit don't ride
  along into the output.

## Unlinked files (`--list-unlinked-files`)

A maintenance action for finding capture files the history has lost
track of, e.g. ones from before history files existed.

- Reads every record in `log.json` and the history files and collects
  the `filename` of each `screenshot` / `contents` / `selection`
  artifact.
- Prints every regular file in the source dir that isn't referenced,
  as sorted absolute paths, one per line.
- Skips the files kept for bookkeeping: `log.json`, history files
  (including ones the history index lists under other names), the
  history index, and the watch files (`.watch-status.json` and its
  temp files, `.watch.pid`, `watch-stop.json`).
- Subdirectories are neither listed nor descended into.
- No `log.json` and no history files is an error (exit 2): every file
  would read as unlinked, which more likely means a wrong directory.
- A capture still being saved can show up briefly (its file lands
  before its record, and Chrome's `.crdownload` partials too), so
  don't act on files from the last few seconds.
- Only lists; it never deletes. It can't combine with the other
  actions, filters, `--copy-to-dir` or `--print_selection` (exit 2).

## `see-what-i-see-history` — scan or search past captures

- **What it does.** Runs the history actions above with whatever
  flags the request implies, then reports (or opens) the matches.
- **When to use it.** Anything past the newest capture: "the last
  three screenshots", "what I captured yesterday", "that page from
  example.com", "the screenshot where I asked about fonts".
- **Not a hand-invoked-only skill.** `/see-what-i-see` and
  `/see-what-i-see-watch` exist because the agent can't know when the
  user just clicked the extension. History has no such tie to a
  live click, so an agent may reach for it on its own whenever an
  older capture would answer the question in front of it. That
  difference in triggering is why it's a separate skill rather than
  flags on `/see-what-i-see`.
- **Cross-referenced.** The see / watch skills carry a one-line
  pointer here, so a request for an older capture lands on this
  skill instead of being answered with the newest one.

### Three phases

The skill works a request in three steps rather than fetching
everything the flags match:

1. **List candidates.** Run with the narrowing flags and read only the
   JSON — no capture files are touched.
2. **Narrow.** The flags are coarse. Usually the records themselves
   settle which captures the user meant; when the criteria are about
   capture *contents*, the candidates get looked at (below).
3. **Act.** Answer from the records when that's enough, and open files
   only for the captures that survived, and only when their contents
   are needed to answer.

Reading every screenshot a listing names is the failure mode this
avoids: an image costs far more context than the record describing it,
and `--all` can name a lot of them.

Re-running the script mid-flow is a Gemini-only need — the records from
step 1 are still in context, so nothing else has a reason to ask again.

### No count, no filter, no run

`SeeWhatISee.py` falls back to `--get-latest` when no action flag is
given, so a history invocation that lost its flags would quietly
describe the newest capture instead of failing. The wrappers pass
`--history`, which makes that case an error (exit 2, with a message
naming the flags) rather than answer a different question than the one
asked. `--help` still works.

### The `--copy` flag (Gemini only)

- `SeeWhatISee.py` accepts it only along with `--gemini`, which the
  Gemini wrapper passes. It means `--copy-to-dir <workspace tmp dir>`.
- Copying is **opt-in** here, unlike the Gemini see / watch wrappers
  which always copy. A listing can name many captures, and copying
  every file before knowing which ones matter is wasted work.
- So the Gemini skill lists and narrows without it, then re-runs with
  `--copy` narrowed to the records it settled on — a record's exact
  `timestamp` as `--filter_time` selects that one record.
- Gemini is the only bundle with the flag at all — in its wrapper and
  in its skill body. The others read the capture dir in place, so
  nothing there passes `--copy` and nothing there handles it; the
  shared instructions never mention it.

### Narrowing on capture content

Some requests can't be expressed as flags — "screenshots from
example.com showing a picture of a bicycle". Step 2 then has to look at
the candidates.

- How is left to the agent: a cheap subagent per candidate (or per
  small group) that reports back a timestamp and a yes/no, or an
  inline look when the candidate set is tiny.
- The guidance fixes the budget, not the mechanism — keep the images
  out of the main conversation, then act on the survivors.
- Tools vary too much here (subagents, batching, parallelism) to
  prescribe one shape.

## `/see-what-i-see-stop`

- Calls the bundle's `see-what-i-see-stop/scripts/stop.sh`,
  a thin wrapper that runs `SeeWhatISee.py --stop`. The unified
  script resolves the watch directory the same way the watcher does and
  ends the watch *session* named by `$DIR/.watch-status.json`: it
  signals the run in flight if there is one (falling back to the
  deprecated `$DIR/.watch.pid` for a watcher an older version started),
  and otherwise — between two runs of a single-shot loop — leaves a
  stop request the session's next run answers on entry. Either way it
  clears the files of the [watch protocol](watch-protocol.md).
- On Windows, or when the run is in another sandbox, it asks the run to
  stop through a file instead of a signal.
- It fails with an error if the capture directory doesn't exist, since a
  sandbox may be hiding it.
- `watch.sh --stop` reaches the same backend code path, since the
  watch wrapper forwards arbitrary flags through.
- Present in every bundle. On the single-shot loops (Gemini,
  Antigravity) it stops the iteration a `/see-what-i-see-watch` loop is
  currently waiting in; that iteration's non-zero exit is what stops the
  loop itself.

## Scripts

Every per-skill script — Claude's get-latest / watch / stop, Gemini's
copy-last-snapshot / watch-and-copy, Antigravity's under
`skills/release-antigravity/`, and the generic set under
`skills/generic-skills/` — is a thin wrapper around a single unified
backend, `SeeWhatISee.py`. Each wrapper
just runs the backend with the right flags, through the launcher beside
it (`SeeWhatISee.sh`).

**Runtime.** The wrappers are `bash` (3.2 or later, which is what macOS
has). Windows needs Git Bash; see
[Running on Windows](#running-on-windows). The backend is Python 3 with
nothing outside the standard library, so a bundle still installs by
copying files. `python3` must be on `PATH` — near-universal on Linux,
and on macOS it comes with the Xcode Command Line Tools rather than the
base system.

```
skills/release-claude/plugin/                ← Claude plugin install tree (mirrored into ../SeeWhatISee-claude/plugin/)
  skills/see-what-i-see/scripts/SeeWhatISee.py            ← unified backend (verbatim copy of skills/SeeWhatISee.py)
  skills/see-what-i-see/scripts/get-latest.sh             ← /see-what-i-see          → SeeWhatISee.py --get-latest
  skills/see-what-i-see-watch/scripts/watch.sh            ← /see-what-i-see-watch    → SeeWhatISee.py --watch --loop
  skills/see-what-i-see-stop/scripts/stop.sh              ← /see-what-i-see-stop     → SeeWhatISee.py --stop
  skills/see-what-i-see-history/scripts/history.sh        ← see-what-i-see-history   → SeeWhatISee.py --history + the caller's history flags
skills/release-gemini/                   ← Gemini extension tree (mirrored into ../SeeWhatISee-gemini/)
  skills/see-what-i-see/scripts/SeeWhatISee.py            ← unified backend (verbatim copy of skills/SeeWhatISee.py)
  skills/see-what-i-see/scripts/copy-last-snapshot.sh     ← /see-what-i-see          → SeeWhatISee.py --gemini --get-latest --copy
  skills/see-what-i-see-watch/scripts/watch-and-copy.sh   ← /see-what-i-see-watch    → SeeWhatISee.py --gemini --watch --catch-up-one --copy
  skills/see-what-i-see-stop/scripts/stop.sh              ← /see-what-i-see-stop     → SeeWhatISee.py --stop
  skills/see-what-i-see-history/scripts/history.sh        ← see-what-i-see-history   → SeeWhatISee.py --gemini --history + the caller's history flags
  skills/see-what-i-see-xtract/scripts/copy-last-snapshot.sh
                                                          ← /see-what-i-see-xtract (wrapper → see-what-i-see's copy-last-snapshot.sh)
skills/release-antigravity/           ← Antigravity plugin tree (mirrored into ../SeeWhatISee-antigravity/ root)
  skills/see-what-i-see/scripts/SeeWhatISee.py            ← unified backend (verbatim copy of skills/SeeWhatISee.py)
  skills/see-what-i-see/scripts/get-latest.sh             ← /see-what-i-see          → SeeWhatISee.py --get-latest
  skills/see-what-i-see-watch/scripts/watch-once.sh       ← /see-what-i-see-watch    → SeeWhatISee.py --watch --catch-up-one
  skills/see-what-i-see-stop/scripts/stop.sh              ← /see-what-i-see-stop     → SeeWhatISee.py --stop
  skills/see-what-i-see-history/scripts/history.sh        ← see-what-i-see-history   → SeeWhatISee.py --history + the caller's history flags
skills/release-codex/plugin/          ← Codex plugin tree (mirrored into ../SeeWhatISee-codex/plugin/)
  Same as Claude's, except:
  skills/see-what-i-see-watch/scripts/watch.sh            ← /see-what-i-see-watch    → SeeWhatISee.py --watch --loop --codex-queue --idle-minutes 120
```

Each install tree is self-contained: each tree carries its own
verbatim copy of `SeeWhatISee.py` next to its `see-what-i-see`
skill's `scripts/` dir, and its own copy of each wrapper.
Self-contained does not mean hand-maintained — the wrappers whose
bodies are the same everywhere live once in `skills/wrappers/` and are
propagated verbatim, so only Gemini's copying wrappers
(`copy-last-snapshot.sh`, `watch-and-copy.sh`, its `history.sh`) are
edited per bundle. Each tree sits inside its client's release image —
`skills/release-<client>/`, which also holds that release repo's
README and other hand-written files — and `skills/copy-release.sh`
mirrors the image onto `../SeeWhatISee-<client>/`. The
`SeeWhatISee.py` copies are kept byte-identical by
`skills/generate-skills.py`, which propagates the canonical
`skills/SeeWhatISee.py`.

Wrappers in `see-what-i-see-watch` / `see-what-i-see-stop` /
`see-what-i-see-history` / `see-what-i-see-xtract` reach across to
the see-what-i-see skill's `scripts/` dir for the backend, via its
launcher `../../see-what-i-see/scripts/SeeWhatISee.sh`
(sibling-relative).

### Running on Windows

The skills need Python 3 and Git for Windows, whose Git Bash runs the
wrappers.

- **Claude Code** uses Git Bash for its `Bash` and `Monitor` tools when
  it's installed, so it runs the wrappers as on other platforms.
- **Agents whose shell is PowerShell**, such as Gemini CLI, run
  `bash.exe` by its full path and pass it the wrapper. Git's installer
  doesn't normally put `bash` on `PATH`, and that name can start WSL,
  which has its own home directory. The skill prompts cover this, from
  `skills/windows-script.template.md`.
- **The launcher**, `SeeWhatISee.sh`, tries `python3`, `python` and
  `py`, and uses the first that runs Python 3. Which of those exist
  depends on how Python was installed, and Windows has a placeholder
  `python3` that only prints how to install it.
- **Paths in arguments:** when Git Bash starts a Windows program, it
  rewrites arguments that look like Unix paths. That would turn a search
  for `/r/aww` into one for `C:/Program Files/Git/r/aww`.
  - The launcher turns this off with `MSYS2_ARG_CONV_EXCL`.
  - It converts the script's own path and the values of `--directory` and
    `--copy-to-dir` itself. A new option that takes a path has to be
    added there too.
- **Line endings:** `.gitattributes` in each release repo keeps LF in
  the scripts, which Git for Windows otherwise converts to CRLF.
- **Stop and takeover** go through files rather than signals; see
  [watch-protocol.md](watch-protocol.md#without-signals-windows).

### The wrapper scripts

| Wrapper | Forwards to `SeeWhatISee.py` flags | Source → Target | Emits |
|---------|------------------------------------|------------------|-------|
| `skills/release-claude/plugin/skills/see-what-i-see/scripts/get-latest.sh`        | `--get-latest`                                  | `$DIR` (in place) | last record |
| `skills/release-claude/plugin/skills/see-what-i-see-watch/scripts/watch.sh`       | `--watch --loop` (forwards `--resume`, `--after`, `--print_selection`, `--stop`, `--directory`) | `$DIR` (in place) | one JSON record per capture, streaming until stopped |
| `skills/release-claude/plugin/skills/see-what-i-see-stop/scripts/stop.sh`         | `--stop`                                        | `$DIR` (in place) | none (just stops the watcher) |
| `skills/release-claude/plugin/skills/see-what-i-see-history/scripts/history.sh`   | `--history`, then the caller's history flags; refuses a run with no count or filter | `$DIR` (in place) | one JSON record per match |
| `skills/release-gemini/skills/see-what-i-see/scripts/copy-last-snapshot.sh`   | `--gemini --get-latest --copy`              | `$SRC_DIR` → `$TARGET_DIR` (copied) | last record |
| `skills/release-gemini/skills/see-what-i-see-watch/scripts/watch-and-copy.sh` | `--gemini --watch --catch-up-one --copy` (forwards `--after`) | `$SRC_DIR` → `$TARGET_DIR` (copied) | one new record per invocation |
| `skills/release-gemini/skills/see-what-i-see-stop/scripts/stop.sh`           | `--stop`                                        | `$SRC_DIR` (in place) | none (just stops the watcher) |
| `skills/release-gemini/skills/see-what-i-see-history/scripts/history.sh`      | `--gemini --history`, then the caller's history flags, which can include `--copy`; refuses a run with no count or filter | `$SRC_DIR`, or → `$TARGET_DIR` with `--copy` | one JSON record per match |
| `skills/release-antigravity/skills/see-what-i-see/scripts/get-latest.sh`   | `--get-latest`                                  | `$DIR` (in place) | last record |
| `skills/release-antigravity/skills/see-what-i-see-watch/scripts/watch-once.sh` | `--watch --catch-up-one` (forwards `--after`) | `$DIR` (in place) | one new record per invocation |
| `skills/release-antigravity/skills/see-what-i-see-stop/scripts/stop.sh`    | `--stop`                                        | `$DIR` (in place) | none (just stops the watcher) |
| `skills/release-antigravity/skills/see-what-i-see-history/scripts/history.sh` | `--history`, then the caller's history flags; refuses a run with no count or filter | `$DIR` (in place) | one JSON record per match |

Codex's wrappers are the same as Claude's, except that its `watch.sh`
also passes `--codex-queue --idle-minutes 120`.

Key differences come from the wrapper-supplied defaults:

- **In-place vs copy.** Claude, Codex and Antigravity wrappers omit
  `--copy-to-dir`, so the unified script just rewrites paths in place.
  Gemini wrappers pass `--gemini --copy`, so it also copies
  referenced files into the workspace tmp dir (required by Gemini's
  sandbox).
- **Loop vs single-emit.** The Claude and Codex `watch.sh` pass
  `--loop`, so the script stays alive and streams every new record as
  a separate JSON line until stopped. Gemini `watch-and-copy.sh` and
  Antigravity `watch-once.sh` pass `--catch-up-one` instead (mutually
  exclusive with `--loop`): each invocation emits at most one record
  and exits, so the agent loops externally.
- **Stop protocol.** Every watch takes part in it (the
  default; `--no-lockfiles` opts out), so a watch is always visible
  to the Capture page and stoppable while a process is actually
  running. What differs is how long that is:
  a `--loop` watcher (Claude, Codex) holds it for the whole watch, a
  single-shot wrapper only for the iteration it is blocked in.
- **Directory resolution.** The unified script supports
  `--directory` and a `.SeeWhatISee` config file
  (`directory=<path>` in `$PWD/.SeeWhatISee` or
  `$HOME/.SeeWhatISee`) in every bundle; the Gemini wrappers
  additionally honor a pre-set `$TARGET_DIR` env var (used by
  tests) when computing `--copy-to-dir`.

### `SNAP_REAL_HOME` handling

Snap-installed Gemini CLI mangles `$HOME`. `SeeWhatISee.py`
honors `$SNAP_REAL_HOME` (when set) only for paths it *defaults*
off of `$HOME` — namely the source download dir and the
`.SeeWhatISee` config file lookup in the user's home dir.
Explicit `--directory` and `--copy-to-dir` arguments are taken at
face value, and `--copy` computes Gemini's workspace tmp
target dir off the (Gemini-mangled) `$HOME` deliberately, since
Gemini's tmp dir lives wherever Gemini puts it.

## Skill prompts

Every SKILL.md under a bundle is **generated**, along with the wrapper
scripts and the `SeeWhatISee.py` copy beside them. Only the bundle's
manifest is edited in place.

Sources all live in `skills/`:

| Source | Feeds |
|--------|-------|
| `<client>.<skill>.md` | that client's `<skill>` SKILL.md |
| `wrappers/<name>.sh` | the wrapper of that name, in each bundle that uses it |
| `SeeWhatISee.py` | every bundle's copy of the backend |

- `<client>` is `claude`, `gemini`, `generic`, `antigravity`, `codex` or
  `mcp-server`; `<skill>` is `see`, `watch`, `stop` or `history`.
  Gemini also has `xtract`, an alias of `see`.
- A source can feed several targets. Antigravity's `see` and `history`
  come from `generic.see.md` / `generic.history.md`, and most wrappers
  are shared outright — only Gemini's copying wrappers (`*.gemini.sh`)
  and Codex's watch wrapper (`watch.codex.sh`) go to a single bundle.
- The `PAIRS` table at the top of `skills/generate-skills.py` is the
  authoritative source-to-target map.

### Shared blocks

Blocks used by multiple templates live as their own files and are inlined
into each top-level template via `[[filename]]` placeholders, which
keeps them identical across all generated files:

- `json-record.template.md` — the JSON-record block.
- `process.template.md` — the "Process the capture:" block.
- `history-usage.template.md` — the history flags, and the list /
  narrow / act phases. Used by the history skills only, but by all of
  them.
- `codex-script.template.md` / `codex-escalate.template.md` — how to run
  a script in Codex, and how to run it outside the sandbox. Used by the
  Codex skills only.

Placeholders are expanded recursively, and a missing one is a hard
error. The wrapper scripts and `SeeWhatISee.py` are copied byte-for-byte
instead (the generator's "verbatim" mode) — shell and Python can
contain `[[ ... ]]` that must not be read as a placeholder.

### What stays per-client

Platform-specific differences live in the top-level templates:

- Claude `watch.md` uses the `Monitor` tool + `--loop` (one
  notification per capture) + takeover of the watch slot;
  Gemini's is a blocking single-shot loop + `--after` re-run;
  Antigravity's is the same single-shot loop, backgrounded; Codex's
  starts a watcher that sends each capture as a message.
- Claude `see.md` calls `get-latest.sh`; Gemini `see.md` uses
  `copy-last-snapshot.sh` via `!{...}`.
- Every `history.md` calls `history.sh`, but only Gemini's tells the
  agent about `--copy` (see [The `--copy` flag
  (Gemini only)](#the---copy-flag-gemini-only)).
- The Gemini, Antigravity, Codex and generic templates carry an
  explicit "do not read the script" line; agents on those clients otherwise open and study
  the wrappers before running them, at a large cost per invocation.

### Running the generator

- `skills/generate-skills.py` — validate; exits non-zero on drift.
  Wired into `pnpm test` via `pnpm run test:skills`.
- `skills/generate-skills.py --diff` — same, plus a unified diff per
  mismatching file.
- `skills/generate-skills.py --update` — regenerate the targets.
