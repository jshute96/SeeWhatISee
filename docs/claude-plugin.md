# Claude plugin notes

This doc captures what we learned building the SeeWhatISee Claude Code
plugin. Most of it isn't about Claude Code plugins in general — the
official docs cover that — it's about the specific choices this repo
made, the gotchas we hit, and how everything fits together. Official
references:

- <https://code.claude.com/docs/en/plugin-marketplaces>
- <https://code.claude.com/docs/en/plugins-reference>
- <https://code.claude.com/docs/en/skills>
- [*The Complete Guide to Building Skills for Claude*](https://resources.anthropic.com/hubfs/The-Complete-Guide-to-Building-Skill-for-Claude.pdf) (Anthropic PDF)

## Dev repo vs. release repo

This repo (`SeeWhatISee`) is **development source**. Users don't install
the plugin from here — they install it from a separate **release repo**,
[`SeeWhatISee-claude`](https://github.com/jshute96/SeeWhatISee-claude),
which holds only what the marketplace needs to ship. Keeping the dev and
release repos separate keeps the marketplace clone small and avoids
shipping the Chrome-extension source / dev tooling to plugin consumers.

The release-repo layout — i.e. what `/plugin marketplace add` clones
and what `${CLAUDE_PLUGIN_ROOT}` ends up resolving to — looks like:

```
SeeWhatISee-claude/                  # release repo
├── .claude-plugin/
│   └── marketplace.json             # catalog: "here is one plugin, find it at ./plugin"
└── plugin/
    ├── .claude-plugin/
    │   └── plugin.json              # plugin manifest (name, ...)
    └── skills/
        ├── see-what-i-see/
        │   ├── SKILL.md
        │   └── scripts/
        │       ├── SeeWhatISee.py    # unified backend (verbatim copy of skills/SeeWhatISee.py)
        │       └── get-latest.sh     # wrapper → SeeWhatISee.py --get-latest
        ├── see-what-i-see-watch/
        │   ├── SKILL.md
        │   └── scripts/watch.sh      # wrapper → SeeWhatISee.py --watch --loop
        ├── see-what-i-see-stop/
        │   ├── SKILL.md
        │   └── scripts/stop.sh       # wrapper → SeeWhatISee.py --stop
        └── see-what-i-see-history/
            ├── SKILL.md
            └── scripts/history.sh    # wrapper → SeeWhatISee.py, caller's history flags
```

`SeeWhatISee.py` is owned by the `see-what-i-see` skill; the
other skills' wrappers reach in sibling-relative via
`../../see-what-i-see/scripts/SeeWhatISee.py`. No
plugin-root-level `scripts/` dir.

In **this** repo, the whole release repo is imaged under
`skills/release-claude/`, entry for entry:

- The two plugin subtrees, plus `README.md`, `LICENSE`, `.gitignore`,
  `.gitattributes`, `AGENTS.md` (with `CLAUDE.md` symlinked to it) and
  the release repo's own `.claude/` shim.
- Nesting the image under `skills/` keeps its dotfiles from colliding
  with the dev repo's own `.claude/` and `.gitignore`.

Publishing a release is a verbatim copy:

```
skills/copy-claude-plugin-release.sh
```

- It expects the release repo to already exist as a sibling of this
  one (`../SeeWhatISee-claude`), and bails otherwise.
- Subtrees go out with `rsync -a --delete`; top-level files are copied
  without `--delete`, so the release repo's `.git` survives.
- Because the copy is verbatim, the release-repo paths are also what
  `marketplace.json` references — e.g. `"source": "./plugin"` — and
  what gets baked into the plugin cache.

Beyond the mirrored image, this dev repo also keeps a **local-dev
shim** at `.claude/` so the plugin works when running Claude Code
directly from this checkout, without going through the marketplace
install path. (The release repo has a shim of its own, imaged at
`skills/release-claude/.claude/`, for running Claude Code inside a
clone of *that* repo.)

```
.claude/
├── settings.json                 # local-dev: bash permissions for plugin scripts + pnpm tests
└── skills -> ../skills/release-claude/plugin/skills/   # local-dev: every plugin skill
```


## `marketplace.json`

The marketplace is the catalog a user adds with
`/plugin marketplace add jshute96/SeeWhatISee-claude`. It declares the
marketplace identity (`name`, `owner`) and lists one or more plugins.
The dev-repo source-of-truth lives at
`skills/release-claude/.claude-plugin/marketplace.json` and gets mirrored into the
release repo's `.claude-plugin/marketplace.json` by the copy script —
so the paths the file references (e.g. `source`) are written from the
release-repo's perspective.

Things that were not obvious:

- **`name` and `owner` are required top-level fields.** Early versions
  omitted them and `/plugin marketplace add` failed the schema check
  with separate errors for each missing field (`name: Invalid input:
  expected string, received undefined` and `owner: Invalid input`).
  `name` is a string; `owner` is an object with at least `name`
  (and optional `email`).
- **Plugin entries use `source`, not `path`.** `"source": "./plugin"`
  is a relative path resolved against the marketplace *root* (the
  directory containing `.claude-plugin/`), i.e. the release-repo root,
  not against `.claude-plugin/` itself.
- **Relative-path sources only work when the marketplace is added via
  git.** If a user adds the marketplace by URL directly to the JSON
  file, relative paths don't resolve and you need a `github`/`url`
  source instead. We use git, so the relative path is fine.
- **Kebab-case names are required.** `see-what-i-see-marketplace` and
  `see-what-i-see` — no spaces, no capitals.

## `plugin/.claude-plugin/plugin.json`

The plugin manifest. Only `name` is strictly required. Everything else
(`description`, `author`, `license`, `repository`, `homepage`,
`keywords`) is optional metadata.

### Where `version` lives (important)

There are up to three places a version field can appear. Only one of
them actually drives update behavior for this plugin:

| Field                                    | What it does |
|------------------------------------------|--------------|
| `marketplace.json` → `plugins[0].version` | **Authoritative** for relative-path plugins. This is what Claude Code uses to decide whether the cached copy is stale. |
| `plugin/.claude-plugin/plugin.json` → `version` | Silently wins over the marketplace entry if both are set. The official guidance is to **omit this** for relative-path plugins; set it only when the plugin ships from git/GitHub/npm/etc. |
| `marketplace.json` → `metadata.version`  | Effectively cosmetic — describes the marketplace itself, not any plugin. Anthropic never increments theirs. Easiest to just leave it out. |

So for this plugin (relative-path source `./plugin`), bumping
`plugins[0].version` in `marketplace.json` is the whole story for
triggering updates. `plugin.json` has no `version` field at all, and
`metadata.version` is absent. If the version string doesn't change,
users don't pick up new code even after a `git pull` — the cached
plugin directory is keyed on version, so same version = same cache.

The Gemini extension, the Antigravity plugin and the Codex plugin use
the same version number. Bump them all together for each skills release
(see `docs/antigravity-plugin.md` and `docs/codex-plugin.md`).

### Duplicated description fields

`description` can appear in three places:

- `metadata.description` — the marketplace.
- `plugins[0].description` — the plugin entry; **this is the load-bearing copy** (what users see in `/plugin` discovery).
- `plugin.json` → `description` — optional metadata.

The other two are optional and can be dropped or left to rot. We keep
`metadata.description` for the marketplace-level blurb but omit the
`description` from `plugin.json` to avoid drift between copies.

## SKILL.md frontmatter

Each skill is a directory under `plugin/skills/<name>/` (in the release
repo; `skills/release-claude/plugin/skills/<name>/` in this dev repo) containing a
`SKILL.md` with YAML frontmatter at the top:

```markdown
---
name: see-what-i-see-watch
description: Start a background loop that watches for new captures ... Each time a screenshot or HTML snapshot is taken, describe what you see and start watching for the next one.
allowed-tools: "Monitor,Bash(${CLAUDE_SKILL_DIR}/scripts/watch.sh:*),Read(~/Downloads/SeeWhatISee/**)"
---
```

Things we learned:

- **`description` is how Claude decides whether to auto-invoke the
  skill.** The Anthropic skills guide says it should include both
  *what the skill does* and *when to use it* (trigger conditions), in
  under 1024 characters. Vague descriptions undertrigger; overly broad
  ones overtrigger.
- **`allowed-tools` uses permission patterns, not bare tool names.**
  The format matches the regular permissions system:
  `Bash(path:*)` allows running `path` with any arguments, `Read`
  allows the Read tool unconditionally, `Read(~/Downloads/**)` scopes
  it.
- **Multiple tools are comma-separated inside a single quoted string**
  in the frontmatter: `"Bash(...),Read"`. An earlier version used
  space-separated values and that silently dropped the second entry.
- **`${CLAUDE_SKILL_DIR}` works inside `allowed-tools` and inline in
  the skill body.** It's substituted at skill-load time to the absolute
  path of the directory holding this skill's `SKILL.md`, so a permission
  pattern or shell command can reference scripts bundled with the skill
  in a way that survives both the cached-install and local-dev layouts.
  See [the substitutions section below](#substitutions).
- **The skill `name` field is what gets the `/name` slash-command
  treatment.** Our skill directories and `name:` fields match
  (`see-what-i-see`, `see-what-i-see-watch`, etc.) to keep things
  predictable.

## Install and update flow

When a user runs:

```
/plugin marketplace add jshute96/SeeWhatISee-claude
/plugin install see-what-i-see@see-what-i-see-marketplace
```

roughly this happens:

1. Claude Code clones the **release** marketplace repo
   (`SeeWhatISee-claude`) into
   `~/.claude/plugins/marketplaces/<marketplace-name>/`. The dev repo
   (`SeeWhatISee`) is *not* cloned by users — it just feeds the release
   repo via `skills/copy-claude-plugin-release.sh`.
2. It reads `.claude-plugin/marketplace.json` and finds the
   `see-what-i-see` plugin entry.
3. Because `source` is a relative path (`./plugin`), it copies `./plugin`
   from the marketplace clone into the plugin cache at
   `~/.claude/plugins/cache/<marketplace>/<plugin>/<version>/`. Each
   version lives in its own directory; orphaned versions get cleaned
   up about 7 days after they stop being the current version.
4. Skills, hooks, MCP servers, etc. are registered from the cached
   copy. `${CLAUDE_PLUGIN_ROOT}` resolves to that cache directory.

Updates go through `/plugin marketplace update` followed by `/plugin` → update.

- An update is *only* triggered if the plugin's effective version has changed (see the version section above).
- If you push new plugin code with the same version, nothing happens on the user's machine.

**No auto-update for third-party marketplaces.**

- Claude Code auto-refreshes the official Anthropic marketplace on startup but does *not* auto-refresh third-party marketplaces.
- Users have to run `/plugin marketplace update` manually (or `git pull` inside `~/.claude/plugins/marketplaces/<name>/`) before `/plugin` will see new versions.
- There's an open feature request for an auto-update flag, but it's not implemented yet.

**The full marketplace repo gets cloned, even though we only need `./plugin`.**

- This is a git limitation, not a Claude Code one: git can't clone a subdirectory.
- `source: "./plugin"` controls what gets copied into the plugin *cache* at install time, but the marketplace clone in `~/.claude/plugins/marketplaces/` always contains the whole release repo.
- The release repo (`SeeWhatISee-claude`) is dedicated to this plugin precisely so that clone is small — the dev tooling and Chrome-extension source live in `SeeWhatISee` and never get cloned by plugin consumers.

## Substitutions

Claude Code expands a few `${...}` substitutions inside SKILL.md before
the body reaches the model. The full list is in the [skills docs][skills-subs];
two are relevant here.

[skills-subs]: https://code.claude.com/docs/en/skills#available-string-substitutions

### `${CLAUDE_SKILL_DIR}` — the per-skill substitution we use

- Resolves to the absolute path of the directory containing *this skill's*
  `SKILL.md`. For plugin skills that's the per-skill subdirectory under the
  cache, not the plugin root.
- Usable in `allowed-tools` patterns and inline in the skill body.
- This is what our SKILL.md bodies reference: e.g. the watcher skill runs
  `${CLAUDE_SKILL_DIR}/scripts/watch.sh`. Each skill bundles its own
  `scripts/` dir under `plugin/skills/<name>/scripts/` (release-repo
  path; dev-repo equivalent under `skills/release-claude/plugin/skills/<name>/scripts/`).
  The unified `SeeWhatISee.py` backend lives next to the
  `see-what-i-see` skill's wrapper; the other skills' wrappers reach it
  via a sibling-relative `../../see-what-i-see/scripts/SeeWhatISee.py`
  that stays inside the plugin root.
- Why this over `${CLAUDE_PLUGIN_ROOT}`: it's the documented per-skill
  substitution, so a skill is self-contained and doesn't depend on knowing
  the plugin layout. It also keeps each `allowed-tools` pattern scoped to
  that skill's own directory rather than the whole plugin.

### `${CLAUDE_PLUGIN_ROOT}` — the broader plugin substitution

- Resolves to the absolute path of the plugin's install directory.
- Usable in: hook and MCP server configs (JSON), SKILL.md frontmatter
  `allowed-tools` patterns, skill body text, and any subprocess spawned
  by the plugin (it's also exported as an env var).
- We don't reference it from any SKILL.md, but it's still the right
  substitution to use from plugin-wide configs (hooks, MCP) when those
  ever appear.

There's a companion `${CLAUDE_PLUGIN_DATA}` for persistent state that should
survive plugin updates; we don't use it.

## Local development

When you run Claude Code from this dev repo without installing the
plugin from the marketplace, the plugin cache isn't involved at all —
and that's where the awkwardness lives.

Two pieces of glue make it work, plus the publishing step:

### `.claude/settings.json`

```json
{
  "permissions": {
    "allow": [
      "Bash(skills/release-claude/plugin/skills/see-what-i-see/scripts/get-latest.sh:*)",
      "Bash(skills/release-claude/plugin/skills/see-what-i-see-watch/scripts/watch.sh:*)",
      "Bash(skills/release-claude/plugin/skills/see-what-i-see-stop/scripts/stop.sh:*)",
      "Bash(skills/release-claude/plugin/skills/see-what-i-see-history/scripts/history.sh:*)"
    ]
  }
}
```

- The allow patterns use the literal in-repo path of each script.
  Claude Code's permission rules are string matches, not realpath
  matches, but the matcher does compare against the
  expansion-substituted form of the SKILL.md command. Empirically
  the literal path matches what the harness actually evaluates here
  (the `${CLAUDE_SKILL_DIR}/...` shape we tried earlier turned out
  to not be needed alongside).
- These rules pre-approve the skills' bash invocations during
  local-dev sessions so `/see-what-i-see*` doesn't prompt.

### `.claude/skills/` symlinks

Claude Code auto-discovers user-scope skills from `.claude/skills/<name>/`.
`.claude/skills` is a symlink to the plugin's skills dir, so running
`/see-what-i-see` in a local checkout picks up the same SKILL.md files
the installed plugin would use — and a skill added to the plugin shows
up locally with no extra symlink:

```
.claude/skills -> ../skills/release-claude/plugin/skills
```

This is equivalent to `claude --plugin-dir ~/dev/SeeWhatISee/skills/release-claude/plugin` for
this project, but automatic — you don't have to remember the flag.

### Iterating on skills

After editing a SKILL.md or any plugin file, run `/reload-plugins`
inside the active Claude Code session to pick up changes without
restarting. This reloads skills, hooks, MCP servers, and LSP servers.

### Publishing a release

Once the dev-repo plugin sources are ready to ship to users, run:

```
skills/copy-claude-plugin-release.sh
```

- It mirrors every top-level entry of `skills/release-claude/` onto
  the release-repo root — the plugin and marketplace subtrees, and
  `README.md`, `LICENSE` and the rest with them.
- It bails if the release repo isn't already cloned as a sibling.
- Only the release repo's `.git` (and the local Claude scratch under
  `.claude/`) is left alone; everything else comes from the image.
- Commit + push the release repo to publish. Bumping
  `plugins[0].version` in `marketplace.json` is what actually triggers
  an update on installed clients (see "Where `version` lives" above).

## Validating the manifests

The official way to check `marketplace.json` and `plugin.json` against
their schemas is `claude plugin validate <dir>` (or `/plugin validate
<dir>` inside a session). Given a directory, it picks up
`.claude-plugin/marketplace.json` or `.claude-plugin/plugin.json`
automatically (preferring the marketplace file if both exist). It also
validates SKILL.md frontmatter and `hooks/hooks.json`.

Either side works, because the image now uses the same conventional
layout as the release repo:

- `claude plugin validate skills/release-claude` auto-discovers
  `.claude-plugin/marketplace.json` here in the dev repo.
- `claude plugin validate skills/release-claude/plugin` checks the
  plugin manifest.
- Validating the release repo itself, after running the copy script,
  checks exactly what users will clone — do that before publishing.

There's no publicly hosted JSON Schema file you can wire into an IDE
for inline validation. The docs reference a schema URL at
`anthropic.com/claude-code/marketplace.schema.json`, but it's a dead
link at time of writing. For now, `claude plugin validate` is the only
check — run it before committing any manifest changes.

## Gotchas we hit

- **Space vs comma in `allowed-tools`.** Space-separated values look
  like they work but silently register only the first tool. Use
  commas.
- **The "contains expansion" permission prompt on `${VAR}/script` commands with arguments.**
  - Running `${CLAUDE_SKILL_DIR}/scripts/watch.sh` on its own is allowed silently.
  - Running the same script with arguments like `--stop` or `--after FILE` triggers a
    one-time "Contains expansion — do you want to proceed?" prompt.
  - Claude Code is being cautious about variable expansion combined with additional tokens.
  - It's per-pattern and remembered for the session — an annoyance rather than a blocker —
    but it's why `watch.sh --after ...` still prompts even though the plain `watch.sh`
    invocation doesn't.
  - The same pattern applied with `${CLAUDE_PLUGIN_ROOT}` previously, and would still
    apply if we ever switched back.
- **Version bumping only works if the plugin's version changes.**
  Bumping *just* `metadata.version` in `marketplace.json` doesn't
  update installed plugins. You have to bump the plugin entry version
  (for relative-path sources) or `plugin.json`'s `version` (for git
  sources).
- **`..` in skill script paths.** Plugins cached from a marketplace
  can't traverse outside the plugin root via `../`. Keep shared
  scripts inside the plugin dir.
  - The sibling skills (`watch`, `stop`) `exec` the unified
    `SeeWhatISee.py` via
    `../../see-what-i-see/scripts/SeeWhatISee.py` — up two levels
    out of their own `scripts/`, across to the `see-what-i-see`
    skill, and back down into its `scripts/`. That's allowed
    because it stays inside the plugin root. What's disallowed is
    escaping the plugin root entirely.
- **Relative-path sources only work over git.** If we ever distribute
  the marketplace as a direct URL to `marketplace.json`, we'd need to
  switch the plugin entry to a `github`/`url` source.
- **Skill-frontmatter `allowed-tools` didn't cover the `watch` skill's
  Read calls reliably (resolved by switching to `Monitor`).**
  - When the watch loop was built on `Bash(run_in_background)` and
    re-launched per capture, the skill's `Read(~/Downloads/SeeWhatISee/**)`
    pattern silenced prompts for `see` and `stop` but not `watch` — every
    re-run after a background task completion re-prompted.
  - Working hypothesis at the time: the skill's scoped permissions
    weren't in effect when the model resumed on a new turn after a
    background task.
  - Old workaround: have users add the `Read(...)` and `Bash(...)`
    entries to their user-level `$HOME/.claude/settings.json`.
  - Current fix: the watch skill now uses the `Monitor` tool, so the
    watcher streams each capture as a notification instead of
    relaunching per event. It relaunches only when the monitor reaches
    its 30-minute limit. The permission-prompt problem goes away with
    the relaunches, so the user-level workaround is no longer needed
    and was removed from `README.md`.
  - Tracking: https://github.com/jshute96/SeeWhatISee/issues/2.
- **Plugin-level `settings.json` permissions didn't gate anything.**
  The plugins reference says only `agent` settings are officially
  supported there; we tried a `permissions` block at the plugin root
  and it was ignored, so the file was removed (commit `0aaee35`).
  Permission gating now relies entirely on skill-level `allowed-tools`
  frontmatter plus the user-level workaround above.
- **No symlinks inside the plugin tree.**
  - **Why.** An earlier iteration had per-skill `scripts` symlinks
    pointing back at a single `plugin/scripts/`. That broke on
    Windows clones with `core.symlinks=false`, which check the
    symlinks out as plain text files.
  - **Current layout.** Each main script sits in a real
    `plugin/skills/<name>/scripts/` directory; no plugin-root
    `scripts/` dir. The unified `SeeWhatISee.py` backend lives
    next to the `see-what-i-see` skill's own wrapper.
  - **How sibling skills share `SeeWhatISee.py`.** They `exec` it
    via the launcher, `../../see-what-i-see/scripts/SeeWhatISee.sh` —
    `..`-traversal inside the plugin root, no symlinks involved.
  - **Dev-repo `scripts/SeeWhatISee.py`.** A single relative
    symlink to the canonical `skills/SeeWhatISee.py`, so e2e
    tests and ad-hoc CLI use can hit the unified backend at a
    stable path. There is no per-skill dev wrapper — tests
    inline the install-time wrapper flags themselves
    (`--watch --loop`, `--copy-to-dir <tmp>`, etc.).
    Local-dev / test convenience only, not part of the plugin
    payload. The shipped per-skill wrappers continue to use
    plain `$(dirname "${BASH_SOURCE[0]}")` (no `readlink -f`,
    for BSD-readlink portability — macOS ≤ 12.2).
