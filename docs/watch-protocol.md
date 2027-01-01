# Watch protocol — showing and stopping a watch script

How the Capture page knows a `/see-what-i-see-watch` loop is running,
and how its Stop button ends one.

- The extension and the script talk only through files in the capture
  directory (`~/Downloads/SeeWhatISee` by default) — no ports, no
  native messaging.
- Script to script — `--stop`, or one watcher replacing another — the
  request goes by signal instead; see [below](#asking-by-signal--stop-and-takeovers).
  On Windows, and between sandboxes, it goes through the same files; see
  [Without signals](#without-signals-windows) and
  [Between sandboxes](#between-sandboxes).

Code: `skills/SeeWhatISee.py` (script side),
`src/capture/watch-status.ts` (protocol),
`src/capture-page/watch-status.ts` (UI).

## The files

| File | Written by | Meaning |
|------|-----------|---------|
| `.watch.pid` | watch script | the original lock — one line, the pid of the run in flight |
| `.watch-status.json` | watch script, `--stop` | the watch session: who it is, and whether it is live |
| `watch-stop.json` | extension, `--stop` | please exit |

Every `--watch` run takes part, streaming and single-shot alike.

- `--no-lockfiles` is the opt-out, for running watchers in parallel
  on one directory. Such a run publishes nothing and can't be stopped
  this way.
- The MCP server's `watch` and its stream subscription take part too,
  but without `.watch.pid` (see [mcp-server.md](mcp-server.md)).

### `.watch-status.json`

While a run is in flight:

```json
{"sessionStarted": "2026-08-30T12:00:00.123456Z", "pid": 12345,
 "expires": "2026-08-30T12:04:30Z"}
```

Between two runs of a single-shot loop:

```json
{"sessionStarted": "2026-08-30T12:00:00.123456Z", "pid": null,
 "expires": "2026-08-30T12:09:12Z",
 "resumeAfter": "2026-08-30T12:04:12.482Z"}
```

A watch held by the MCP server, which is a long-lived process the watch
is only one part of:

```json
{"sessionStarted": "2026-08-30T12:00:00.123Z", "pid": 12345,
 "expires": "2026-08-30T12:04:30Z", "kind": "server"}
```

- **`sessionStarted`** — when the session began, and its identity. Set
  once, adopted unchanged by every later run, named by a stop request.
  Compared as an exact string, never re-parsed into a date and
  re-serialized: microsecond precision would not survive a round trip
  through JavaScript's `Date`.
- **`pid`** — the run in flight, or `null` in a gap. What `--stop` and
  a replacing watcher signal, when there is one.
- **`pidNamespace`** — which set of processes `pid` belongs to. Written
  only on Linux, by the script. See [Between sandboxes](#between-sandboxes).
- **`expires`** — the freshness deadline, and the whole of it. There is
  no separate heartbeat field to reason about.
- **`resumeAfter`** — the `--after` value the next run of this session
  is expected to carry. A `--loop` watcher also writes it while it
  runs, as the last capture it has dealt with; see
  [Resuming a killed watch](#resuming-a-killed-watch).
- **`kind`** — absent for the script, `"server"` for a watch a
  long-lived server holds. It decides how the session is stopped, and
  what the Capture page calls it. See
  [Sessions that outlive their process](#sessions-that-outlive-their-process).
- **`ended`** — `true` when a `--loop` watch ended by itself: it reached
  its `--idle-minutes` limit, or couldn't send a capture to Codex.
  Otherwise absent. No further run is due, so `--stop` reports nothing to
  stop and keeps the record for `--resume`.
- No version field. A file without one is the shape above; a later
  script can add one if it ever has something to distinguish.

### `watch-stop.json`

```json
{"sessionStarted": "2026-08-30T12:00:00.123456Z",
 "requestedAt": "2026-08-30T12:05:00Z", "pid": 12345}
```

- **`sessionStarted` is the only field acted on**: honor the request if
  it names my session, delete it as a leftover if it doesn't — a
  request naming nobody included, since no run could ever act on it.
  There is no half-written case to allow for: `chrome.downloads` swaps
  the finished file into place.
- `requestedAt` and `pid` are there so a stray file explains itself.
  `pid` is null when the request was written into a gap.
- Written by the Capture page's Stop button via
  `chrome.downloads.download`, and by `--stop` when there is no live
  run to signal.
- **The only one of the three that isn't a dotfile.** That is a
  constraint, not a preference: `chrome.downloads.download` is the
  extension's only way to write a file, and it rejects leading dots
  outright with `Error: Invalid filename`.

### `.watch.pid` is frozen, and deprecated

- Every released version of the script parses the whole file as an
  integer, so nothing may be added to it — not a second line, not an
  annotation. That is why the session state went into a separate file.
- It stays strictly **process**-scoped: written on entry, removed on
  every exit, absent during a gap. That is what an old bundle expects,
  and the session file is where anything longer-lived belongs.
- It buys backwards compatibility and nothing else. Dropping it would
  break two cross-version cases, both against older scripts:
  - an older `--stop` wouldn't find a watcher a newer script started; and
  - an older watcher wouldn't take the slot from a newer one, leaving
    two watchers on the same `log.json`.
- The script reads it only as a fallback: no session file but a live
  pidfile means an old bundle's watcher holds the slot, so stop or
  displace that.
- To remove it later: drop `pidfile_pid`, the fallback in `watcher_pid`,
  the write in `claim_watch_slot`, and the cleanup of the file. The
  extension never reads or writes it, so nothing changes there.

### Sessions that outlive their process

Two kinds of thing can hold a session:

- **The script**, which *is* its watch — stopping it and ending the
  process are the same event.
- **The MCP server**, which holds a watch while also serving
  `get_latest`, resources and everything else (see
  [mcp-server.md](mcp-server.md)).

`kind` says which, and the stop rules follow from it:

| | absent (the script) | `"server"` |
|--|--|--|
| Asked to stop by | a signal, or `watch-stop.json` | `watch-stop.json` only |
| "It stopped" means | the process is gone | the session record cleared |
| Escalation | SIGTERM, then SIGKILL | never |
| Writes `.watch.pid` | yes | no |

Why a server is never signalled:

- SIGKILL escalation would take down a server that is still answering
  everything else. Its watch ending is not its life ending.
- Node reserves SIGUSR1 to start its inspector, so the one signal the
  protocol treats as "please stop" is the one signal a Node process
  should not be sent.
- Signals don't exist on Windows, where the server is expected to run.
- It never writes `.watch.pid`, for the same reason: an older `--stop`
  reads only that file and would SIGTERM the process behind it.

The file channel works for both, which is what makes this cheap: the
extension's Stop button already writes `watch-stop.json`, and every
watcher already looks for it.

## Sessions, not processes

A watch is not one process. The Gemini, generic and Antigravity loops
are a *series* of blocking runs, one per capture, driven by the agent
re-running the script with `--after <ts>`.

- The user starts, sees and stops a **session**; the script only ever
  is a **run**.
- Between two runs — the agent describing the capture it was just
  handed, and the user asking about it — no process is watching.
- Publishing only the run is what made a stop landing in that gap
  vanish, made the indicator flicker, and made `--stop` answer "nothing
  to stop" about a watch that was very much running.

So `.watch-status.json` describes the session, and outlives the runs
that take turns holding it.

### Identity is separate from liveness

- `sessionStarted` says *who*; `expires` says *whether anyone is there
  right now*. The Capture page reads only the second.
- Keeping them apart is what lets a session be recognizable long after
  it stops looking live: a run that comes back late still knows who it
  is, while the page has long since stopped claiming a watch is
  running.

### `resumeAfter` — proving a run is the next iteration

- A run that exits normally records the timestamp of the record it just
  emitted. That is exactly the value the agent is told to pass back as
  `--after`.
- A starting run compares its own `--after` with the file's
  `resumeAfter`. Equal → it is the next iteration of that session, and
  adopts it. Different, or no `--after` at all → it is a *different*
  watch, and takes the slot over.
- That answers two questions no timestamp comparison could: whether a
  gap stop is aimed at me, and whether the loop I belong to has been
  displaced by another one.
- If an agent drops or mangles `--after`, the match simply fails and
  the run reads as a new watch. Degraded, not broken.

### Resuming a killed watch

A `--loop` watcher has no gaps of its own, but its client can end it.
Claude Code's `Monitor` does so after at most 30 minutes, and the agent
then starts another with `--resume`, until the watch has been idle for
2 hours (see [cli_commands.md](cli_commands.md)).

- On SIGTERM, or when it reaches its `--idle-minutes` limit, a `--loop`
  run leaves its status file with `pid: null`, its `resumeAfter`, and a
  lease that has already expired. The Capture page shows no watch, since
  the agent may be gone for good.
- Windows ends a process without giving it a chance to do that. So a
  running `--loop` watcher keeps `resumeAfter` up to date as it goes.
- `--resume` adopts the session in the status file and goes on from its
  `resumeAfter`, as if that had been passed as `--after`. It can't tell
  whose session that is, so if another script watcher took the slot in
  the meantime, it continues from that one's place.
- `--stop` between the two is answered as in any other gap: the request
  waits, and the `--resume` run exits on entry. The exception is a watch
  marked `ended`, where only the user would resume it.
- With nothing to resume, it warns and watches as usual. That includes
  a watch that was killed while `log.json` was still empty, where a
  `--stop` before the `--resume` run is lost too.
- It never resumes a `kind: "server"` session.

### Which one restarts a loop: `--after` or `--resume`

Use `--after` when the agent has a timestamp to pass. Use `--resume`
when the script was killed or reached its idle limit, and the agent may
not have one.

| | `--after <timestamp>` | `--resume` |
|--|--|--|
| Used by | the single-shot loops | the Claude and Codex streaming watches |
| Why the script ended | it exits after each capture | `Monitor` killed it at its time limit, or it reached its `--idle-minutes` limit |
| Who keeps the place | the agent, from the last capture it received | the script, in `resumeAfter` |
| Role of the status file | shows that this run continues the session | also supplies the place |

Either way, the script finds that timestamp in `log.json`, emits what
follows it, and then waits for more.

`--after` is safer where it works, so the single-shot loops keep it:

- It names a capture the agent received. `resumeAfter` names the last
  one the script printed, so a capture printed just before a kill is
  lost if it never reached the agent.
- It can't continue from another watcher's place by mistake.
- It finds the place even if the status file is gone.

### The two lease lengths

- **Running: `now + 90s`, refreshed every 30s** from the same 0.5s poll
  loop that watches `log.json`. This is a liveness proof, and its
  length is set by how long a SIGKILLed watcher's ghost may keep
  advertising itself.
- **In a gap: `now + 5 min`.** This one covers an agent thinking — describing a capture, answering a
  follow-up — before it re-runs the script. An active loop never
  reaches it, since every re-invocation rewrites the file.
- Too short a gap lease is the expensive mistake: the indicator would
  vanish mid-conversation and take the Stop button with it. Too long
  only leaves an abandoned watch advertised for a few minutes.

## What a run does on entry

1. **Read `.watch-status.json`.** A session whose `resumeAfter` matches
   my `--after` is mine: adopt its `sessionStarted`. With `--resume`,
   any script session with a `resumeAfter` is. Otherwise mint a new
   session, stamping `sessionStarted = now`.
2. **Displace whatever is still running.** A status file naming a live
   `pid` — or, for an old bundle's watcher, a live `.watch.pid` with no
   session file — gets the takeover signal and the escalation behind
   it. Only then is the slot free.
   - A run that can't be signalled, on Windows or in another sandbox,
     is displaced by step 3 alone. It exits at its next poll, when it
     reads a record that isn't its own.
   - A `kind: "server"` session is displaced without a signal: writing
     our own record over it *is* the notice, and the server steps aside
     when it reads one that isn't its session's.
3. **Claim the slot**: rewrite the status file with my `pid` and the
   running lease, and write `.watch.pid`. Claiming *before* checking
   for a stop leaves no window where a request arrives, finds nobody
   published, and is discarded by the run that was starting.
4. **Read `watch-stop.json`.** Names my session → delete both files,
   say so on stderr, exit 3 without waiting for a capture. Names
   anything else → delete it as a leftover and start watching.
5. **Poll**, re-checking the stop file every 0.5s, so a request landing
   after step 4 is caught the ordinary way.

Step 2 applies **even when the session is mine**. Adopting a session is
not permission to share it with another process, and a live pid under
my own `sessionStarted` means the previous run never exited — wedged
somewhere, or the agent re-invoked without waiting for it. One watcher
per slot either way; the outgoing run reports being replaced.

## Stopping — the four sequences

Two triggers (the Capture page's Stop button, and `--stop`) times two
moments (during a run, and in a gap).

### Stop during a run

Both triggers reach a live process, and it answers within a second.

```
 page ── watch-stop.json ─▶ run: poll loop notices within 0.5s
 --stop ── SIGUSR1 ───────▶ run: handler
                            └─ deletes stop request, status file, pidfile
                               "Stopping: stop requested"
                               exit 3   (0 under --loop)
```

### Stop button in a gap

The request waits on disk for the next run, which honors it on entry.

```
run A ─emit T─▶ exit 0                              run B starts (--after T)
   status: sessionStarted=S, pid=null,
           resumeAfter=T, expires=now+5min
                       │                                  │
   page ── watch-stop.json {sessionStarted: S} ────────────┤
                                                           ├ resumeAfter==T → I am S
                                                           ├ request names S → mine
                                                           └ exit 3 on entry
```

- The loop stops at the agent's **next invocation**, not at the next
  capture — run B never waits.
- The page can hide the indicator as soon as it has written the
  request; it does not have to wait out the lease.

### `--stop` in a gap

`--stop` finds `pid: null` with a `resumeAfter`, which is a session
between runs — not the absence of one. It has nothing to signal, so it
writes the request itself.

```
--stop ─▶ status: pid=null, resumeAfter=T   (a session, between runs)
          ├ writes watch-stop.json {sessionStarted: S}
          ├ sets expires = now      → the page stops showing a watch
          └ leaves the status file  → run B can still recognize itself
```

- **It must not delete the status file.** That record is the only thing
  that lets run B know the request is its own. Delete it and run B
  mints a fresh session, finds a request naming a session that no
  longer exists, discards it, and the loop carries on.
- Zeroing `expires` is what separating identity from liveness bought:
  the record survives as identity while the page immediately stops
  claiming a live watch.

### A stop nobody comes back for

The agent never runs the script again — the user stopped it, or closed
the CLI.

- The status file sits there with `expires` in the past, so the page
  shows nothing and `--stop` reports no live run.
- Nothing needs to sweep it: the next watch either resumes it (matching
  `resumeAfter`) or overwrites it (not matching), so it is one file,
  not litter.
- A leftover `watch-stop.json` is inert for the same reason — it names
  a session that no run will ever adopt, and the next fresh run deletes
  it.

### What `--stop` reports

| State it finds | What it does | What it says |
|---|---|---|
| live `pid`, `kind` absent | signals it | `Stopping existing watcher` |
| live run that can't be signalled (on Windows, or in another sandbox) | writes the request, waits for the record to clear | `Stopping existing watcher` |
| `kind: "server"` | writes the request, waits for the record to clear | `Asked the MCP server ... to stop` |
| `pid: null` with `resumeAfter` | writes the request, zeroes the lease | `The watch on <dir> will stop when the agent next runs it` |
| no session, or an expired one with nothing to resume | clears leftovers | `No watch to stop` |
| no capture directory, or a request it can't write there | exits 1 | an error that suggests running outside the sandbox |

## Asking by signal — `--stop` and takeovers

The stop file is the extension's channel. Between two copies of the
script — `--stop`, or a new watcher taking the slot — the request goes
by signal instead, whenever there is a live pid to send it to:

- **SIGUSR1** — please stop (`--stop`, i.e. `/see-what-i-see-stop`).
- **SIGUSR2** — a new watcher is taking the slot.

The watcher catches both and shuts down exactly as it answers a stop
file: files released, `Stopping: stop requested` or `Stopping: replaced
by a new watcher` on stderr, then exit 3 (0 with `--loop`).

Why these two signals:

- Their default disposition is *terminate*, so a watcher from an older
  bundle — no handler installed — still dies. Takeover can't be left
  to the outgoing watcher's cooperation.
- Nothing else sends them: terminals send SIGINT, supervisors and
  `timeout` send SIGTERM. So receiving one can only mean this script
  asked, which is what makes the clean exit code trustworthy.
- SIGTERM and SIGINT keep their old meaning — killed — and still exit
  143 after releasing the files. The exception is a `--loop` run's
  status file on SIGTERM; see
  [Resuming a killed watch](#resuming-a-killed-watch).

The escalation, in `kill_pid`:

- SIGUSR1/2 first, with a couple of seconds' patience — it is the only
  stage that ends in a clean exit code, so it is worth waiting on.
- Then SIGTERM, then SIGKILL, half a second apart, for a watcher wedged
  somewhere its handler can't run.

So the clean exit code is best-effort. A watcher blocked writing to a
stdout nobody is draining doesn't reach its handler in time and takes
the SIGTERM instead, exiting 143 like any other kill.

### Without signals (Windows)

Windows has no SIGUSR1 or SIGUSR2. Python's `os.kill` there terminates
the process for nearly any signal number, so it can't be used even to
check that a pid exists. The script never calls it on Windows, and uses
the files instead:

- **`--stop` during a run** writes `watch-stop.json` and waits up to 2
  seconds for the session's record to clear.
- **A takeover** writes the new watcher's record over the old one. Each
  watcher checks on every poll that the record still names it, and exits
  with `Stopping: replaced by a new watcher` when it doesn't.
- **A run counts as live** while its lease hasn't expired, rather than
  while its pid exists. `--stop` asks even after that, since a live run
  takes up to 30 seconds to renew its lease after the computer wakes
  from sleep.
- **A watcher that was killed** leaves its record behind. `--stop` gets
  no answer, so it clears the files and reports `No watch to stop`. If
  the record has a `resumeAfter`, the request waits for the next run
  instead.
- **Nothing is escalated.** A watcher too stuck to poll keeps running
  until its agent or the user ends it.

Reading, replacing or deleting a file can fail on Windows while another
process has it open. The script retries replacing and deleting these
files, and reading the status file and `log.json`.

`HAVE_SIGNALS` in the script selects this path. The tests cover it on
any platform by removing the two signals before running the script.

### Between sandboxes

A sandbox can give each command its own process numbers, as
Antigravity's does in Auto mode. A `pid` saved in one sandbox means
nothing in another. It can even be the number of an unrelated process
there, or of the script reading it.

- Each run records its `pidNamespace`: the Linux namespace number, and
  the start time of that namespace's first process. Linux reuses the
  number alone once a sandbox is gone.
- When the record's `pidNamespace` isn't the reader's, the script never
  signals the `pid`. It stops or takes over the watch through the files,
  exactly as on Windows.
- `.watch.pid` can hold only the number. It is ignored when the status
  file shows that the same number came from another sandbox.
- Anything that rewrites a record must keep its `pidNamespace` with its
  `pid`, as the MCP server's `stop_watch` does.
- A record without `pidNamespace` is from an older script, and its `pid`
  is signalled as before.
- Every run checks on each poll whether another has replaced its record,
  since it can't know whether the next one will be able to signal it.

Files are not used for everything, because signals also end a watcher
that is stuck, and ones from older versions that don't check the files.

A sandbox can also hide the capture directory or make it read-only:

- `--stop` and the actions that read captures report a missing directory
  as an error, rather than as no watch or no captures.
- `--stop` also reports an error when it can't write a request. In a
  read-only directory with no watch, it still reports `No watch to stop`.

### Exit codes a loop reads

Stopping a single-shot run stops the *run*. The loop stays stopped
because the run exits non-zero, which the skill tells the agent means
"do not restart":

- **3** — stopped on request: a `watch-stop.json` naming this session,
  a `--stop`, or a replacement watcher. All three print a
  `Stopping: ...` line on stderr saying which.
- **Any other non-zero** — killed or errored. The script's own error
  exits are 1 and 2; a signal it doesn't handle shows up as 128 + the
  signal number. SIGTERM and SIGINT it *does* handle, and both exit 143
  after cleaning up its files.
- A `--loop` watcher exits **0** on a stop request instead: the process
  ending is itself the end of the watch, with nobody left to misread
  the code.

## Who cleans up what

The extension deletes no files here. (It erases the *download record*
for its stop request once the file lands, so the request doesn't sit
in Chrome's download list pointing at a file the watcher is about to
remove — but the file itself is left for the script.) Every file
removal is the script's:

- **End of a session** (stop request, signal, takeover): drops
  `.watch.pid` and `.watch-status.json`, each only if it still names
  this run's session — checked, then deleted, so a run claiming the
  slot inside that window is repaired by its next heartbeat. A run acting on a stop request deletes that
  request first, so it can't outlive the session it stopped.
- **A `--loop` run that was killed** (SIGTERM) **or reached its idle
  limit**: drops `.watch.pid`, and leaves
  the status file for a `--resume` run, with `pid: null` and a lease
  that has expired.
- **End of a run, session continuing**: drops `.watch.pid`, and
  rewrites the status file with `pid: null`, `resumeAfter` and the gap
  lease.
- **Startup**: overwrites a status file it didn't recognize as its own,
  and deletes a `watch-stop.json` naming any other session.
- **`--stop`**: ends a live session the same way; in a gap it writes a
  request instead and deliberately leaves the status file behind.
- **Orphaned `.watch-status.json.<pid>.tmp`**: swept by both startup
  and `--stop`, the two paths that can SIGKILL a run mid-write and
  leave one behind for good.

The status file is written to `.watch-status.json.<pid>.tmp` beside it
and renamed into place, so a reader never catches it half-written. Same
directory (the rename is only atomic within a filesystem) and
pid-suffixed, so two runs racing for the slot don't collide on it. Runs
in separate sandboxes can share a pid, but would also have to write at
the same moment.

## Pausing — captures a watcher passes over

The **Pause** button in the Capture page's watcher box doesn't touch
the watch. It marks the *capture*, so a user can save one for the
history, or to hand to some other agent, without interrupting the
watch or stopping it.

### The flag

- A save made while Pause is armed carries `skipInWatcher: true` in
  its `log.json` record. Nothing else in the record changes.
- Only watching honours it. `--get-latest`, `--all` / `--limit`, the
  MCP `get_latest` tool and the History page all show the record like
  any other.
- Watchers step over a `deleted` tombstone the same way, cursor still
  advancing — but unlike a paused capture, *every* reader skips those.
  See [`log-consistency.md` → Deleting a capture](log-consistency.md#deleting-a-capture).
- Pause is armed per Capture page and sticky: it means "skip the next
  capture", whoever is watching, so a watch replaced by another one
  doesn't clear it.
- It clears when nothing is watching at all — the box goes with the
  watch, and armed state the user can't see or click off is worse than
  re-arming.

### What a watcher does with one

- Passes it over and keeps waiting. A single-shot run does **not**
  exit on one — it goes back to waiting, so the agent's turn is not
  spent on a capture it was asked not to see.
- `--after` catch-up drops them from the pending batch. A batch that
  is left empty falls through to the poll loop rather than returning.
- The script's cursor advances past a skipped record, so it is never
  re-offered. `resumeAfter` still names the last record actually
  emitted — a run that has emitted nothing hands the session back
  unchanged, since it only hands back on the way out with a capture.
- The MCP server filters `watch` results and every read of
  `seewhatisee://captures/stream`, bootstrap read included, and doesn't
  ring a subscriber's doorbell for one. The client's cursor stays where
  it is — the record is simply not in any read, so nothing lies about
  what the client has been handed.

## The Capture page's side

- **Needs "Allow access to file URLs"** (off by default, in
  `chrome://extensions`). Detection is a `file://` read; without it the
  page reports no watcher and shows nothing. There is no probe-based
  fallback — a Stop button whose effect we could never confirm is
  worse than no button.
- Reads on load, and again whenever the page is brought back to the
  front (throttled). Not on a timer: the moment the user looks at the
  page is when the answer has to be right.
- **A watch exists iff `expires` is in the future.** One comparison,
  whether or not a run is in flight — the gap is no longer visible to
  the page at all.
- It also reads `watch-stop.json`: a request naming the session it is
  showing means that watch is over, however long the lease has left.
- **Only looks in the extension's own capture directory.** A watcher
  started with an explicit `--directory` somewhere else publishes a
  status file the page never sees, so it shows nothing — working as
  intended, not a bug.
- The indicator sits at the right end of the button row, after the Ask
  buttons, and is hidden whenever no watch is visible. Its tooltip
  names what is watching, from `kind`: a watch script, or an MCP
  server.
- **Pause** sits beside Stop and changes nothing on disk — it arms the
  `skipInWatcher` flag for the next save from that page. See § Pausing.
- **Stop** writes the request carrying the session id it is showing,
  then hides the indicator. Success is no longer inferred from an
  absent file, so a stop in a gap is reported honestly rather than as
  the "success it didn't have" the old rule produced.

## Version compatibility

|  | old script | new script |
|--|-----------|-----------|
| **old extension** | today's behaviour | publishes a session file nobody reads; expires on its own |
| **new extension** | no status file → no indicator, no Stop button | detect + stop, gaps included |

An old watcher is invisible to the Capture page rather than showing a
Stop button that silently does nothing. `--stop` by pid keeps working
in every combination, because nothing about `.watch.pid` changed.

Signals cross versions too, in both directions, at the cost of the
clean exit code:

- An old watcher has no SIGUSR1/2 handler, so it dies of the default
  disposition. The skills still read that non-zero exit as "stopped,
  don't re-run".
- An old `--stop`, or an old watcher taking the slot, sends SIGTERM. A
  new watcher handles that as a kill and exits 143 without a
  `Stopping: ...` line, so a routine replacement is reported to the
  user as an unexpected stop.
- An old script takes the slot through `.watch.pid` alone and knows
  nothing about the session file, so it strands one. The lease covers
  that: the page ignores it, and the next new-script run overwrites it.
- An old watcher in another sandbox can't be replaced. It doesn't check
  whether it was displaced, so its next heartbeat overwrites the new
  watcher's record, and the new watcher exits. `--stop` can't reach the
  old one either, since its record doesn't show which sandbox its `pid`
  is from. The Capture page's Stop button does end it.
