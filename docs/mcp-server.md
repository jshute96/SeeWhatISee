# MCP server

A local MCP (Model Context Protocol) server that exposes the same
"read the latest capture" / "watch for new captures" operations as the
`SeeWhatISee.py` skill backend, but as a structured server any
MCP-aware client can call.

## Why

- **Reach beyond the bundled clients** — Claude Code, Codex,
  Antigravity and Gemini CLI. Claude Desktop, Cursor, Zed, Continue and other MCP
  clients can use SeeWhatISee without each one needing its own per-tool
  skill wrapper.
- **Structured I/O.** Typed tool schemas instead of stdout-line parsing
  of a shell script.
- **Real push notifications for watch.** Subscriptions replace the
  current `--loop` polling + per-line notification scrape.
- **Future extensibility.** Server-side helpers (HTML→markdown
  extraction, thumbnailing, search) become feasible without changing
  every wrapper.

The shell scripts and SKILL.md wrappers stay; the MCP server is an
*additional* surface, not a replacement (at least for v1).

## Stack and layout

- **Language:** TypeScript, using the official
  `@modelcontextprotocol/sdk` package.
- **Bundling:** `esbuild` or `tsup` to a single bundled
  `dist/server.js` — code + deps in one file. No native modules in the
  hot path.
- **Distribution:** publish as `@see-what-i-see/mcp-server` on npm; users
  invoke via `npx -y @see-what-i-see/mcp-server`.
- **Repo layout:** `mcp-server/` at the repo root.
  - `mcp-server/src/server.ts` — single source file (server probably
    won't grow past one file).
  - `mcp-server/package.json` — local manifest, declares the SDK
    dependency and the `build` / `start` scripts.
  - `mcp-server/dist/server.js` — bundled output; `.gitignore`d.
- **Runtime:** Node ≥ 20 (matches Node SEA support era; also what
  most MCP clients ship with).

## Source-dir resolution

Mirrors `SeeWhatISee.py` exactly so users don't need separate config.
Resolved **once** at server startup; tool calls don't take per-call
directory overrides — the server has one source dir for its whole
lifetime.

- An optional CLI arg `--directory DIR` on the server itself overrides
  everything (passed via `args` in the user's MCP config).
- Otherwise, parse `.SeeWhatISee` in `cwd` then `$HOME` for a
  `directory=...` line.
- Otherwise, default to `$HOME/Downloads/SeeWhatISee`.
- `$SNAP_REAL_HOME` overrides `$HOME` if present (same reason as the
  shell script — snap-installed clients mangle `$HOME`).
- On Windows, the user profile directory is used instead of `$HOME`.

No `--copy-to-dir` equivalent. MCP clients read the absolute paths the
tools return directly; they don't have the workspace-sandbox limitation
the Gemini CLI does.

## How files are returned by `get_latest` / `watch`

Captured files are exposed as **resources**, not raw paths. Each tool
call returns, per record:

- A **JSON metadata block** (a `text` content block) — the record with
  each artifact's on-disk `filename` dropped, leaving its capture flags
  (`hasHighlights`, `format`, …). The flags are keyed by role.
- Per artifact, a **`resource_link`** content block — `name` is the role
  (`screenshot` / `contents` / `selection`), carrying the file's
  `file://` `uri` and `mimeType` (plus `size` when the file is on disk).

The locator is **not duplicated**: the `uri` / `mimeType` live only on
the `resource_link`; the metadata block joins to it by role. A link is a
reference, not the bytes — it costs no context until read. Clients with
their own file tool can open the `file://` path directly.

### Inlining

The bytes can also come back inline — as an `image` content block for
images, or an embedded `resource` block otherwise (so HTML / markdown
arrive as files, not assistant text). Inline content is returned **in
addition to** the `resource_link`, never instead of it.

- **`return_inline: true`** — inline every artifact.
- **`return_inline: false`** — links only.
- **Omitted (default)** — inline only a `selection` of 10 KB or smaller
  (selections are usually tiny; this saves a round-trip). Everything else
  is link-only.

If an artifact's file is missing or escapes the source dir, inlining is
skipped for that artifact (its link still stands) rather than failing the
whole call.

## Capabilities

### Tools

#### `get_latest`

Returns the most recent record from `log.json`.

- **Input:** `{ return_inline?: boolean }`.
- **Output:** a JSON metadata block plus a `resource_link` per artifact
  (and optional inline content) — see
  [How files are returned](#how-files-are-returned-by-get_latest--watch).
  The metadata mirrors `SeeWhatISee.py --get-latest` (see
  `skills/json-record.template.md`) except each artifact's `filename` is
  dropped; the file's locator rides on its `resource_link`.
- **Errors:** structured error if `log.json` is missing or empty
  (parallel to the shell script's "No captures yet" messages).

#### `watch`

Returns new capture records — drains any pending, then blocks for the
next one if none are pending.

- **Input:**
  - `after?: string` — timestamp from a prior record, used as a resume
    cursor. Returns the records that follow it. If absent or `null`,
    pending state is "empty" — falls straight through to the blocking
    wait.
  - `timeout_ms?: number` — max time to block waiting for a new
    capture. Default and cap discussed below.
  - `return_inline?: boolean` — same meaning as on `get_latest`.
- **Output:** the content blocks for each new record, concatenated (same
  per-record shape as `get_latest`). A single
  `{ records: [], after }` text block if the timeout fired with nothing
  new.
  - That `after` is the cursor to pass on the next call: the one given,
    or the newest record's timestamp when the call started (`''` for an
    empty log).
  - Without it, a client that hasn't received a capture yet would have no
    cursor, and would miss captures taken between two calls.
- **Behavior:**
  - With `after`: behaves like `--watch --after <ts>` (without
    `--catch-up-one`) — emit *all* the records it hasn't seen,
    immediately, then return.
    - The drain is positional: it emits whatever follows that record in
      log order (see [`cli_commands.md`](cli_commands.md)).
    - When `after` isn't an exact in-log timestamp, the chronological
      fallback takes over — already-present records newer than it are
      still returned at once rather than blocking.
  - With `after` and nothing following it yet: fall through to the
    blocking wait. On wake it returns *every* record it hasn't seen (a
    coalesced burst is delivered whole, never just the latest), or empty
    on timeout.
  - Without `after`: blocking wait only — on wake, every record that
    arrived after the call started; empty on timeout.
- **No missed records.** The watcher is armed before a catch-up read, so
  a capture landing in the gap between the call and the watch arming is
  caught by that read, not stranded until the next change. Combined with
  returning the whole batch on every wake, a client that advances its
  cursor to the **last** record returned never skips a capture. Last in
  log order, which isn't always the newest timestamp — a slow save can
  arrive carrying an earlier one.
- **Why a single tool, not two:** matches the "drain + wait" loop a
  client naturally writes. Splitting it into `pending_since` +
  `wait_for_next` would force every caller to compose them.

##### `watch` timeout — how long can it block?

- **Server side:** we don't need a small cap. The watcher waits for an
  `fs.watch` event or a `setTimeout`, and checks the log file twice a
  second, so an hours-long block costs almost nothing locally.
- **Client side is the real limit.** Each MCP client picks its own
  per-request timeout — typically 30–60 s. The server can advertise a
  long timeout, but if the client times the RPC out, the call dies
  regardless.
- **Recommended defaults:** default `timeout_ms` to ~60 s; allow values
  up to ~10 minutes. Document the tradeoff in the tool description so
  the model knows that for genuinely long waits it should either
  call `watch` in a loop or use the subscription resource.
- **For minutes-to-hours waits, use the subscription.** That's what
  `seewhatisee://captures/stream` is for — no per-request timeout,
  server pushes whenever a capture arrives.
- **The watch prompt's polling path** uses a 10-minute
  timeout, which is the server's own cap (`DEFAULT_WATCH_MAX_MS`), or
  the client's limit if the agent knows that is shorter.
  - A client with a shorter limit gives the agent a timeout error. The
    prompt says to treat that as an empty result and call again.
  - It stops after 30 idle minutes (no captures or user messages), since
    every empty call adds to the session history and uses tokens.
  - At the limit it calls `stop_watch`, so the Capture page stops showing
    a watch right away.
  - The agent keeps track of the idle time. The limit is shorter than
    the Claude skill's 2 hours because a client that ends calls after
    60 seconds would need 120 of them to reach that.
  - Its first call uses `timeout_ms: 0`, only to get a starting cursor.
    A longer first call could hit the client's limit and return none.
  - To resume, the agent passes its cursor as `after`.
  - The subscription path has no idle limit, since waiting costs nothing.

#### `stop_watch`

Ends the watch published in the capture directory, whoever holds it.

- **Input:** none.
- **Output:** one JSON text block:

  ```json
  {"result": "stopped", "kind": "server",
   "message": "Stopped the watch this server was running"}
  ```

  - `result` — `"stopped"` (the watch let go of the slot),
    `"queued"` (nobody was in flight; the request waits for the watch's
    next run), or `"nothing"` (no watch published).
  - `kind` — `"server"` or `"script"`, whichever held it. Absent on
    `"nothing"`.
  - `message` — the same sentence in words, for the model to relay.
- **Behavior:** the same three-way answer as `SeeWhatISee.py --stop`,
  reached through the file channel (see
  [Taking part in the watch protocol](#taking-part-in-the-watch-protocol)).
  It can stop a CLI watch loop as well as its own watch: whatever the
  status file names is what gets asked.
- **Why a tool at all:** without it a model that can see a watch has no
  way to end one, and "stop watching" is a thing users say. It is also
  what the `see-what-i-see-stop` prompt calls.

There are no separate file-reading tools. Files are read through the
resources interface below (or the client's own file tool at the
`file://` path, or `return_inline`).

### Resources

#### `file://…` captured files

Any file under the source dir can be read as a resource.

- **`resources/read`** on a `file://` URI returns the contents — `text`
  for text/HTML/markdown/JSON, a base64 `blob` for images and other
  binaries.
- **Not listed.** `resources/list` does *not* enumerate captured files
  (it would dump the whole capture history). Clients discover files via
  the `resource_link` blocks in tool results and read them by URI;
  `resources/read` accepts any in-dir `file://` whether listed or not.
- **Constraint:** the URI must resolve (after symlink resolution) inside
  the configured source dir. Everything else is rejected with a
  structured error — no arbitrary file reads.

#### `seewhatisee://captures/stream` *(subscribable)*

The push-notification equivalent of `--watch --loop`.

- Client calls `resources/subscribe` with this URI once.
- Server fires `notifications/resources/updated` whenever a new
  record appears in `log.json`.
  - Raw `fs.watch` events are **debounced** (`WATCH_DEBOUNCE_MS`): one
    logical capture emits several events (overlapping file + dir
    watchers, content-vs-mtime events, multi-write download bursts), so
    the watcher coalesces a burst into a single notification once writes
    go quiet. Without it, a single capture fired multiple notifications.
- Client reads the resource to fetch records (see the read shapes
  below) after each notification.
- `fs.watch` can miss a change, so while anything is watching, the
  server also checks every `LOG_POLL_MS` whether `log.json` has
  changed. The `watch` tool uses the same watcher, and reads the log
  once more when it times out.
- On unsubscribe (or client disconnect), the watcher tears down.

**The notification is a doorbell, not the data.** `resources/updated`
carries no payload and is allowed to coalesce, so it can't be the
delivery channel — the lossless path is a **cursored read**:

- **Bare read** (`seewhatisee://captures/stream`) returns the single
  latest record (`{ record: null }` when the log is empty). A client
  reads this once on subscribe to seed its cursor.
- **Cursored read** (`seewhatisee://captures/stream?after=<timestamp>`)
  returns `{ records: [...] }` — everything the client hasn't seen, in
  log order. Re-reading after each notification recovers a coalesced or
  dropped ping.
- **Same cursor rule as the `watch` tool**: positional from the record
  carrying that timestamp, not a `>` compare. The log is in append
  order, and a slow save can carry an earlier timestamp than the record
  before it — comparing would skip those permanently.
- The fallback compare covers a cursor that has aged into a history file,
  and the empty cursor (`?after=`) a client bootstrapped on an empty log
  uses: no record matches `''` and every timestamp sorts after it, so
  the whole log comes back.
- A non-empty cursor that isn't a canonical ISO-8601 UTC timestamp is
  rejected — the fallback compare is lexical, which is chronological
  only for that fixed-width format.

**Discovery.**

- The bare stream is a concrete `resources/list` entry.
- Two `resources/templates/list` templates let a client (or an
  Inspector-style UI) construct the parameterized reads:
  - `seewhatisee://captures/stream{?after}` — the cursored stream read.
  - `file://{+path}` — a captured file by path (`{+path}` is reserved
    expansion so slashes aren't encoded). The template advertises the
    shape, but `ensureUnderSource` still gates it: only paths under the
    capture source dir are readable.

**Why this is loss-free.** The client loop:

- Subscribe → bootstrap read → on each notification, cursored-read from
  its last-seen timestamp, process the returned records, advance the
  cursor.
- A coalesced or even dropped notification is harmless — the next read
  still drains everything after the cursor.
- Slicing after the matched cursor, rather than comparing timestamps,
  is what tolerates out-of-order arrivals.

**Residual gaps (irreducible on stdio).** If the *final* notification is
dropped and no capture ever follows, the client won't learn of the last
record until the next ping or a manual read; an occasional poll or the
blocking `watch` tool is the backstop.

**Fallback when the client doesn't support subscriptions:** the same
client can still poll with the `watch` tool. Both code paths live in
the server; only the client's capabilities decide which one gets used.

### Prompts

Both prompts are exposed via MCP's `prompts/list` and surface as slash
commands in clients that render prompts (Claude Desktop, Claude Code).
They are the MCP-side equivalents of today's two main SKILL.md files.

#### `see-what-i-see`

- **Args:** none.
- **Renders to:** instructions that tell the model to call
  `get_latest`, then process the returned record according to the
  same rules as the `skills/mcp-record.template.md` +
  `skills/process.template.md` blocks.

#### `see-what-i-see-watch`

- **Args:** none.
- **Renders to:** instructions to subscribe to
  `seewhatisee://captures/stream` (preferred), or fall back to looping
  on the `watch` tool with `after` set to the cursor from the previous
  call if the client doesn't support subscriptions. Then process each delivered
  record using the same template blocks.

#### `see-what-i-see-stop`

- **Args:** none.
- **Renders to:** instructions to call `stop_watch` and relay what it
  reports. The client still owns its subscription's lifecycle; the
  prompt exists because a watch is now visible outside the client —
  on the Capture page, and to `SeeWhatISee.py --stop` — so "stop
  watching" needs an answer that reaches those too.

## Sharing the prompt body with the SKILL.md templates

The MCP prompt bodies are generated through the same pipeline as the
SKILL.md files, so wording can't drift:

- `[[process.template.md]]` is shared verbatim with the SKILL.md files.
- The record block uses `[[mcp-record.template.md]]`, which shares its
  `[[record-common.template.md]]` head with the shell skills'
  `[[json-record.template.md]]`, differing only in the artifact-locator
  tail (`resource_link`/`uri` vs `filename`).

Pipeline (edit the leftmost; everything to the right regenerates):

```
skills/mcp-server.{see,watch}.md         (templates, edit these)
        │  skills/generate-skills.py
        ▼
skills/mcp/{see-what-i-see,see-what-i-see-watch}/SKILL.md  (committed; also installable skills)
        │  mcp-server/build-prompts.mjs
        ▼
mcp-server/src/prompts.generated.ts      (gitignored — TS strings)
        │  tsc + esbuild
        ▼
mcp-server/dist/seewhatisee-mcp.js       (single-file bundle, prompts inlined)
```

- The `.md` templates carry YAML frontmatter (`name`, `description`)
  alongside the body, so both the `prompts/list` description and the
  `prompts/get` body come from the same source.
- The same `skills/mcp/*/SKILL.md` files double as installable skills
  for clients that support an MCP server's tools but not its prompts —
  they drive the `see-what-i-see` MCP server's tools directly.
- `skills/generate-skills.py` validates `skills/mcp/*/SKILL.md` against
  the templates as part of `pnpm run test:skills` (root-level script,
  wired into `pnpm test`); drift fails the check.
- `mcp-server/build-prompts.mjs` runs from `prepare` (which also
  runs `tsc`), so a fresh `pnpm install` leaves `dist/` ready for a
  direct `node --test tests/<file>.mjs` invocation. The `test` and
  `build` scripts also re-run it on every test / build.

## Taking part in the watch protocol

The server publishes its watch the same way the script does, so the
Capture page's indicator and Stop button work against it and
`SeeWhatISee.py --stop` reaches it. The protocol itself is
[watch-protocol.md](watch-protocol.md); this is only what the server
does with it.

### What counts as a session

- **A `watch` call** is a run: it claims the slot on entry and hands
  the session back on return, with `resumeAfter` set to the last record
  it returned, or the cursor it watched from if it returned none.
  Between two calls the session sits in a gap lease, visible and
  stoppable.
- **The server remembers its own session** across those calls, so a
  client moving its cursor around doesn't turn one watch into two. The
  `resumeAfter` match the CLI loops rely on is the other path: it is how
  a *restarted* server picks a session back up, having forgotten it.
- **A stream subscription** is a `--loop` watcher: the session is live
  from `resources/subscribe` until unsubscribe or disconnect, its lease
  refreshed on a timer. No `resumeAfter` — it has no gaps.
- **`get_latest` publishes nothing**, like `--get-latest`.
- Every record the server writes carries `kind: "server"`, which is
  what tells `--stop` to ask by file rather than by signal, and the
  Capture page to say "An MCP server" rather than "A watch script".

### Being stopped

All four routes end at the same place — the session record clears, and
whoever was watching is told:

- **The Capture page's Stop button** writes `watch-stop.json` naming
  the session. The server is already watching that directory, so it
  sees the request, deletes it, and ends the watch.
- **`SeeWhatISee.py --stop`** writes the same file for a
  `kind: "server"` session instead of signalling.
- **The `stop_watch` tool**, for a user who says "stop watching" to the
  model.
- **Displacement**: a CLI watcher starting writes its own session
  record. The server notices the record no longer names its session and
  ends its watch, rather than two watchers running on one log.

The server learns of these file changes from `fs.watch`. It also checks
each time it refreshes its lease, in case `fs.watch` missed one.

What the client sees, since MCP has no exit codes:

- A `watch` call in flight returns normally with `"stopped"` set —
  records it had already drained included — which the prompt reads the
  way the shell skills read exit 3: the watch was stopped on purpose,
  don't call `watch` again.
- A subscriber gets a `resources/updated` notification, and the next
  stream read carries `"stopped": true`.

### Paused captures

- A record carrying `skipInWatcher` never reaches a watching client:
  it is filtered out of `watch` results and of every read of
  `seewhatisee://captures/stream`, the no-cursor bootstrap included.
- A `watch` call whose whole drain was paused captures keeps waiting
  for the timeout rather than returning them.
- The subscriber doorbell doesn't ring for one. It fires on a
  `log.json` change, but only when the last record a watcher may be
  handed has changed — so a paused capture wakes nobody, and the next
  real capture still rings whether or not paused ones landed behind it.
- `get_latest` and the `file://` resources are unaffected — the
  capture is still there for a user who asks for it by hand.

### Deleted captures

- A `deleted` tombstone — what the History page's Delete leaves in
  `log.json` — is filtered out of everything: `get_latest`, `watch`
  results, and every stream read. Filtered *after* the cursor lookup,
  so `?after=<a deleted record's timestamp>` still resolves
  positionally; that is why the tombstone keeps its timestamp.
- A `log.json` holding nothing but tombstones makes `get_latest` say
  "every capture … has been deleted" rather than "empty".
- A `watch` in flight drains nothing from the rewrite and keeps
  waiting.
- The subscriber doorbell keys on the newest watchable record, so
  deleting an older capture rings nobody. Deleting the *newest* one
  does ring, and the cursored read that follows comes back empty; one
  empty wake per such deletion is accepted.

### Coexisting with a CLI watch

- One watch per capture directory is the protocol's rule, so
  subscribing or calling `watch` displaces a `/see-what-i-see-watch`
  loop running in another terminal.
- Displacement runs both ways, and neither side signals the other: a
  script taking the slot rewrites the record, and the server steps
  aside when it sees a record that isn't its session's.
- `--no-lockfiles` opts a server out of publishing entirely, for
  deliberately running both. Same name and meaning as the script's, so
  the opt-out is one thing to know rather than two.

## Differences from `SeeWhatISee.py`

| Concern              | `SeeWhatISee.py`                          | MCP server                          |
|----------------------|-------------------------------------------|-------------------------------------|
| Single read          | `--get-latest`                            | `get_latest` tool                   |
| Drain + wait         | `--watch [--after TS]` (one-shot)         | `watch` tool with `after`           |
| Streaming loop       | `--watch --loop`                          | `captures/stream` subscription      |
| Stop watcher         | `--stop`, or the extension's Capture page (see [watch-protocol.md](watch-protocol.md)) | `stop_watch` tool, `--stop`, or the Capture page — same protocol |
| Inline selection     | `--print_selection`                       | small selections inline by default; otherwise `return_inline`, or `resources/read` on the selection's `file://` URI |
| Workspace copy       | `--copy-to-dir DIR`                       | not needed; clients read in place   |
| Source dir override  | `--directory DIR`                         | `--directory` server arg (startup only — no per-call override) |
| History listing      | `--all` / `--limit N`, narrowed by `--search` / `--filter_site` / `--filter_time`; reads the `history-*.json` files as well as `log.json` | no equivalent yet — the server only ever reads the tail of `log.json` |

## Decisions

- **Single bundled file.** `esbuild` or `tsup` produces one
  `dist/server.js`; no transitive `node_modules` at the user's end.
- **`fs.watch` for the watcher, with a timer as backup.** Stdlib, no
  extra dependency, fine for watching one file.
  - The timer covers changes `fs.watch` doesn't report.
  - It also retries when the log couldn't be read, which can happen on
    Windows while another process has the file open.
  - It takes over after an `fs.watch` error. Windows reports one when
    the capture directory is deleted.
  - Deleting the directory also deletes the watch record, so a published
    watch ends then, reported as `"replaced"`.
- **No server-side processing (markdown extraction, OCR, etc.).** The
  server's job is to expose captures; transformation lives client-side
  (or in the extension).
- **The server exits when the client closes its stdin.** `cli.ts`
  handles this, since the SDK doesn't. Closing the server also ends its
  watch and removes the watch record, so the Capture page stops showing
  it.

## Possible future features

- **`seewhatisee://latest` resource.** A read-only resource that
  resolves to the latest record (same content as `get_latest`'s
  output). Would let clients with an `@`-mention UI attach the latest
  capture by reference. Skipped in v1 — `get_latest` covers the same
  ground for the prompts we ship.
- **Single-binary distribution.** Bun `--compile` for cross-platform
  binaries published to GitHub Releases, for users without Node.
- **`list_recent_captures` / `search_captures` tools.** Multi-record
  queries beyond "latest" and "after a timestamp".

## Cross-references

- [`docs/cli_commands.md`](cli_commands.md) — the shell-script commands
  this server parallels.
- [`docs/claude-plugin.md`](claude-plugin.md) — how the SKILL.md
  surface is wired in Claude Code today.
- [`skills/SeeWhatISee.py`](../skills/SeeWhatISee.py) — the unified
  backend whose flag surface this server mirrors.
- [`skills/mcp-record.template.md`](../skills/mcp-record.template.md)
  (+ its [`record-common.template.md`](../skills/record-common.template.md)
  head) and [`skills/process.template.md`](../skills/process.template.md) —
  the template blocks the MCP prompts are generated from.
