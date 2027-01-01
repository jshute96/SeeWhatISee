# Antigravity plugin notes

Notes on the SeeWhatISee plugin for **Google Antigravity** and its
`agy` CLI. Official references:

- <https://antigravity.google/docs/ide/plugins/>
- <https://antigravity.google/docs/ide/skills/>
- <https://antigravity.google/docs/cli/plugins/>

## Why a separate bundle

- Antigravity reads plain `SKILL.md` skills, so it *can* run the
  `skills/generic-skills/` set unchanged.
- But the generic watch skill makes the agent choose between a
  streaming watcher and a polling loop. Antigravity agents were
  observed picking badly, and reading the scripts to decide.
- The Antigravity bundle removes the choice: one watch script, one
  documented loop.
- It also gets a `plugin.json`, so the whole thing installs as one unit
  instead of a set of loose skill folders.

## What Antigravity's plugin format gives us

A plugin is a directory. Only `plugin.json` is required; everything else
is optional:

```
plugin.json                 # name, version + description
skills/<name>/SKILL.md      # what we ship
rules/                      # unused
mcp_config.json             # unused (see below)
hooks.json                  # unused
```

- Skills inside a plugin behave like standalone skills. `agy` lists them
  as `/<plugin>:<skill>` slash commands, such as
  `/see-what-i-see:see-what-i-see-watch`. The short form, such as
  `/see-what-i-see-stop`, works too.
- `SKILL.md` frontmatter recognizes `name` (optional, defaults to the
  folder name) and `description` (required, used for relevance).
- No `${...}` skill-directory substitution is documented, unlike Claude's
  `${CLAUDE_SKILL_DIR}` — so the skills name scripts the way the generic
  set does: `./scripts/foo.sh` "(relative to this skill's directory)".
- We ship no `mcp_config.json`: the MCP server is installed separately
  and covers the same ground. See `docs/mcp-server.md`.

## Templates

The bundle's SKILL.md files are generated like every other client's,
but it only owns the templates that actually differ:

| Skill     | Template                |
|-----------|-------------------------|
| `see`     | `generic.see.md`        |
| `watch`   | `antigravity.watch.md`  |
| `stop`    | `antigravity.stop.md`   |
| `history` | `generic.history.md`    |

- Where nothing client-specific is needed, the `PAIRS` table in
  `skills/generate-skills.py` — the source-to-target map the generator
  works from — points the Antigravity target straight at the generic
  template.
- That avoids a second identical file that would have to be updated by
  hand every time the generic one changes.
- If Antigravity later needs its own wording for one of those, add an
  `antigravity.<skill>.md` and repoint that one row.

## Install locations

The easy path is the `agy` CLI, which accepts a git URL — it shallow-clones
the repo into `~/.gemini/config/plugins/<plugin-name>/`:

```bash
agy plugin install https://github.com/jshute96/SeeWhatISee-antigravity
```

- Antigravity's plugin docs show this for GitHub URLs
  (`https://antigravity.google/docs/plugins?tab=cli`).
- It requires `plugin.json` at the *repo root*, which is why the release
  repo is laid out that way (see below).
- There is no `agy plugin update`, and only marketplace plugins update
  automatically. To pick up a new version of a plugin installed from a
  URL, run the install again, which replaces the old copy. A symlinked
  clone (below) updates with `git pull` instead.
- Uninstall with `agy plugin uninstall see-what-i-see`.

### Version and validation

- `plugin.json` carries a `version`. `agy plugin validate` warns without
  one, because the plugin marketplace in Antigravity doesn't list a
  plugin that has no version.
- Keep it the same as the Claude plugin's version in `marketplace.json`,
  the Gemini extension's in `gemini-extension.json` and the Codex
  plugin's in `plugin/plugin.json`, and bump them all together for each
  skills release.
- Check the release image with
  `agy plugin validate skills/release-antigravity`. It warns that
  `AGENTS.md` is never loaded; that file is for agents working in the
  release repo, not a plugin rule, so the warning is expected.

Otherwise Antigravity discovers plugins by directory:

| Scope             | Path                                          |
|-------------------|-----------------------------------------------|
| Global            | `~/.gemini/config/plugins/<plugin-name>/`      |
| Single workspace  | `<workspace>/.agents/plugins/<plugin-name>/`   |
| `agy` CLI         | `agy plugin install <path-to-plugin-dir>`      |

So a manual install means copying or symlinking a clone of the release
repo into one of those paths.

### Marketplaces

`agy plugin install <plugin>@<marketplace>` works only with Google's own
marketplaces:

- `antigravity-plugins-official`, the default for a bare plugin name,
  and `antigravity-plugins-partners`.
- Installing from them needs an `agy` sign-in.
- Antigravity updates marketplace plugins automatically, using the
  `version` in `plugin.json`.
- A third-party plugin gets listed by applying through the partner
  intake form in `https://antigravity.google/docs/build-plugins.md`.
- There's no documented way to register a marketplace of our own, so we
  publish only the GitHub release repo.

## Dev repo vs. release repo

Same pattern as the Gemini extension (see `docs/cli_commands.md`): each
top-level entry lands as a sibling at the release-repo root.

| Dev path (this repo)                  | Release path (`SeeWhatISee-antigravity`) |
|---------------------------------------|-------------------------------------------|
| `skills/release-antigravity/plugin.json` | `plugin.json`                           |
| `skills/release-antigravity/skills/`     | `skills/`                               |

- The plugin *is* the repo root — that's what `agy plugin install
  <git-url>` needs. There is no `plugin/` subdirectory, unlike the
  Claude release repo.
- Publish with `skills/copy-antigravity-plugin-release.sh`.
- It bails unless `../SeeWhatISee-antigravity` already exists as a
  sibling clone.
- Subdirectories are mirrored with `rsync -a --delete`; top-level files
  are copied without `--delete`, since the release root also holds
  README, LICENSE and other files the dev tree doesn't manage.
- The copy is verbatim, so anything in the dev tree that references its
  own location must use the *release* path.

## The watch loop

Pinned to the single-shot path — `watch-once.sh` per capture — rather
than the streaming `watch.sh` the generic and Claude bundles use:

- Each run waits for the next capture, prints one JSON record, exits.
- The skill re-runs it with `--after <last timestamp>`, which returns
  immediately if a capture landed while the previous one was being
  processed.
- The published watch session keeps the waiting run visible to the
  extension's Capture page and stoppable from there or from
  `/see-what-i-see-stop`.
- Antigravity runs the script in the background, so the conversation
  stays live while a run waits — unlike the Gemini CLI bundle, which
  uses the same single-shot loop but parks the conversation on it.
- The output is still one record per run, so the agent still drives the
  loop; the streaming path would buy nothing here.

## The Auto mode sandbox

`agy` (1.6.7) runs commands in a sandbox in Auto mode, its default.

- **It hides `~/Downloads`**, which appears as an empty, read-only
  directory. The scripts fail there, and the agent then runs them again
  outside the sandbox. Antigravity may ask the user to approve that.
- **Each run of the watch loop can ask for approval again**, which pauses
  the loop until the user answers. Choosing to always allow the command,
  for the conversation or permanently, lets the loop run unattended.
- When the capture directory is missing, every script reports an error
  that mentions a sandbox. The prompts tell the agent to respond to that
  error by running the script again outside the sandbox.
- **Each command has its own process numbers.** With a capture directory
  that the sandbox can write to, watches run inside it, and are stopped
  through files. See
  [watch-protocol.md](watch-protocol.md#between-sandboxes).
- To test the default behavior, use a capture directory under
  `~/Downloads`. One in the workspace or `/tmp` isn't hidden.

## Capture files are read in place

- Antigravity reads absolute paths outside the workspace, so the
  wrappers hand back real paths under `~/Downloads/SeeWhatISee/`.
- No `--copy-to-dir` staging, unlike the Gemini CLI bundle.
- If that ever stops being true, the fix is the Gemini one: add a
  `--copy` flag to `history.sh` and a copying variant of the watch
  wrapper.

## "Do not read the scripts"

Every Antigravity, Gemini, Codex and generic SKILL.md carries an explicit
**do not read the script** line. Without it, agents on those clients often open and study
the shell scripts and `SeeWhatISee.py` before running anything — a large,
pointless context cost on every invocation.
