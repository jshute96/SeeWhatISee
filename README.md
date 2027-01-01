<p><img src="docs/chrome-web-store/promo-tile.png" alt="SeeWhatISee — The ultimate screenshot tool for vibe-coding" width="440"></p>

# SeeWhatISee Chrome Extension

Click the toolbar icon to open the *Capture* page. Pick what to send
(screenshot, page HTML, selected text, or just the URL), mark it up
or add a prompt, and ship it to a web chatbot, a CLI agent, or other
tools using the MCP server.

- **Web targets** — *Claude*, *ChatGPT*, *Gemini*, *Google*.
- **Agent targets** — *Claude Code*, *Codex*, *Google Antigravity* and
  *Gemini CLI*, via bundled `/see-what-i-see` skills that read captures
  saved to `~/Downloads/SeeWhatISee/`.
- **MCP targets** (*Experimental*) — Claude Desktop, Cursor, Zed, Continue, etc.

See [Usage](#usage) for the full feature tour, agent [Skills](#coding-agent-skills-for-claude-code-etc), or [Installation](#installation).

See a [demo video here](https://youtu.be/X97j29qx2mU).

The *Capture* page:

![Capture page with highlight drawn over a Wikipedia article](docs/images/readme-screenshot.png)

## Usage

### Chrome extension

#### Activate SeeWhatISee

- Click the extension icon ![icon](src/icons/icon-16.png) to open the *Capture* page.
  - Default hotkey: `Ctrl+Shift+X` (`⌘+Shift+X` on Mac)
- Double-click to save a screenshot (or selected text) immediately.
  - Default hotkey: `Ctrl+Shift+E` (`⌘+Shift+E` on Mac)
- Right-click for more options.
  - Capture after a 3-second delay (e.g. to activate hover states).
  - Save capturable elements directly.
  - Upload an image directly to the *Capture* page.
  - Reopen the last *Capture* page after closing it.
  - Open the [*History* page](#history-page) of past captures.
- Right-clicking on an image lets you capture that image directly.

#### Capturing selected text

When text is selected on the page, clicking the icon saves the selection (by default).  You can also save selected text on the *Capture* page.

Text can be saved **as HTML**, **as text**, or **as markdown** (the default).

Saving as markdown uses a lightweight conversion that includes headings, bullets, links, tables, and some simple formatting, converting to a format that's friendly and efficient for both humans and agents to read.

#### *Capture* page

This page allows full control of what's captured.  You can add highlights on the page and **add a prompt telling the agent what you want to do**.

Click **Capture** or press `Enter` in the prompt field to submit.

On this page, you can:

- Choose what to save: **screenshot**, **HTML**, or **selection**.
  - You can preview or edit the HTML or selection text with the pencil icon ![icon](docs/images/edit-icon.png).
  - Copy the saved filenames to the clipboard with the copy icon ![icon](docs/images/copy-icon.png).
  - Save to other locations with the download icon ![icon](docs/images/download-icon.png).

- Add an optional **Prompt**.
  - `Enter` submits; `Shift+Enter` or `\+Enter` inserts a newline.
  - HTML copied from a web page is converted to markdown during **Paste**.
    - *Paste as plain text* (`Ctrl-Shift-V`) pastes the original copied text.

- Annotate the screenshot with **drawing tools**:
  - Draw **boxes**, **lines** or **arrows**.
  - Use the **black box** to redact and hide parts of the image.
  - Drag box edges to resize them.
  - **Crop** the image by drawing a rectangle, or dragging borders.
  - **Zoom** in or out. (Also with `Ctrl+mouse wheel`, trackpad pinch, or `Alt +/-`.)
  - **Undo** or **Reset** (undo all edits) to revert edits.
  - **Copy** to clipboard.
  - **Save** to a file.

- The **More…** menu has extra image actions:
  - **Shrink last drawn box to fit content** — tighten the last box or redaction you drew or edited (or the crop region) around its content, stripping whitespace or borders around the outer edges.
  - **Replace with cropped image** — apply the crop, replacing the current image.
  - **Convert last drawn box** — change the last box, redaction, or crop into one of the others (for when it was drawn with the wrong tool).
  - **Copy** / **Paste image edits**, and **Import image edits from last capture** — copy a capture's drawings and crop onto another capture of the same size, for lining up before/after screenshots.

> [!TIP]
> If you add a prompt, the agent will follow it when reading this snapshot, focusing on highlighted areas in the screenshot.

##### Watcher indicator

While an agent is running `/see-what-i-see-watch` (or an MCP watch), the *Capture* page shows **Watcher running** next to the buttons.

- **Pause** — the watcher skips the next capture from this page, so you can save something to the history (or for another agent) without stopping the watch.
- **Stop** — end the watch.

#### *History* page

A searchable table of recent captures, with screenshot thumbnails, links to the saved files, the page URL and title, and the prompt.

- Open it from the toolbar icon's right-click menu, or the **History** button on the *Capture* and *Options* pages.
- Search by URL, title, or prompt text.
- **Load older captures** reads captures beyond the most recent 100.
- **Reopen** starts a new *Capture* page from a past capture's screenshot, page, prompt and selection. The original capture is left alone.
- **Restore** on the latest capture reopens its *Capture* page, like *Restore last capture* in the menu.
- The trash button deletes a capture's files and its log record.
- **Snapshots directory** opens the capture folder in a new tab.

#### **Ask** buttons — Sending to web chatbots

Click **Ask** to send the selected files and the prompt to one of the chatbots on the web.

Use the drop-down menu to select a target — opening a new tab (↗) or continuing in an existing tab (📌).

Click a provider icon to start a new tab in
- **Claude**; Requires login. Supports **Claude Code** too, but with image uploads only.
- **ChatGPT**; Supports uploading at most two files per prompt.
- **Gemini**; Requires login to upload images.
- **Google**; Does a Google search with the prompt and an uploaded image. Requires login to upload images.

While viewing a chatbot page, the toolbar context menu lets you **Set this tab as the Ask button target**.

> [!TIP]
> Some chatbot providers require an account and that you are logged in. You can change the default and remove unsupported providers on the *Options* page.

#### Keyboard and mouse shortcuts

> [!NOTE]
> On a Mac, `⌘` replaces `Ctrl` in all shortcuts, and `⌃+Option` replaces `Alt`. `Option` alone also works outside text fields.

##### Activating SeeWhatISee

- `Ctrl+Shift+X` — open the *Capture* page.
- `Ctrl+Shift+E` — save a screenshot (or selected text) immediately.

> [!TIP]
> These are suggested defaults. Chrome might not apply them if it thinks something else uses those keys.

> [!TIP]
> You can change these hotkeys, and add hotkeys for other *Save* actions, from `chrome://extensions/shortcuts` (which is linked on the *Options* page).

##### *Prompt* field

- `Enter` — submit.
- `Shift+Enter` or `\ Enter` — insert a newline.
- `Ctrl+V` — *Paste as markdown* (if selection content is HTML, it's converted to markdown).
- `Ctrl+Shift+V` — *Paste as plain text*.

##### *Capture* and *Ask* buttons

- `Shift+click` - Do the action without closing the *Capture* tab.
- `Ctrl+click` - Do the action and close the *Capture* tab.

##### Zoom and pan

- `Alt +` / `Alt −` — zoom in / out by 2× per press.
- `Ctrl+mouse-wheel` or trackpad pinch — zoom smoothly.
- `Ctrl+drag` (or middle-click drag) — pan.
- Arrow keys while panning — pan by one image pixel, for precise alignment.

##### Drawing

- `Shift+drag` — draw without snap and without grabbing resize handles.
- `Ctrl+Shift+drag` — draw without grabbing resize handles, with snap still on.
- Arrow keys while drawing or resizing — nudge the drag point by one output pixel.
- `Ctrl+Z` — undo, and `Ctrl+Y` (or `Ctrl+Shift+Z`) — redo.

#### Options

Open the **Options** page from the toolbar context menu or with the button on the *Capture* page.

You can configure:

- **Ask** button providers — Which web chat provider is the default, and which others show up.
- *Capture* page *Prompt* settings — `Enter` behavior, and whether to *Capture* or *Ask* by default.
- Default items to save — on the Capture page and when you double-click.
- Toolbar icon and context menu 
  - Default actions for *Click* and *Double-click*
  - Hotkeys (set on the Chrome settings page chrome://extensions/shortcuts)

### Coding agent skills (for Claude Code, etc.)

These skills read captures straight from `~/Downloads/SeeWhatISee/`.
They need Python 3, and on Windows,
[Git for Windows](https://git-scm.com/downloads/win).

Install them for
[Claude Code](#claude-code-plugin),
[Codex](#codex-plugin),
[Google Antigravity](#antigravity-plugin) or
[Gemini CLI](#gemini-cli-extension). For other agents, install the
[generic skills](#skills-for-other-coding-agents).

Every agent gets the same commands. In Codex, they start with `$` instead of `/`.

- `/see-what-i-see` — read the latest capture and describe it
- `/see-what-i-see-watch` — watch for new captures in the background, and look at each one as it appears
- `/see-what-i-see-stop` — stop a running watch loop
- `/see-what-i-see-history` — find and analyze past captures

If you've added a prompt with the capture, the agent will follow it.

You can also add a prompt after any command above and it'll also be applied
on each capture. For example,

- `/see-what-i-see` `What font is the heading on this page?`
- `/see-what-i-see-watch` `Just report the capture filenames`

A running watch shows on the *Capture* page, which can
[pause or stop it](#watcher-indicator). Only one watch runs per capture
directory: starting a new one takes over from the old one.

#### Per-agent differences

- **Claude Code** and **Codex** stop watching after 2 hours with no captures or
  messages. You can ask the agent to resume the watch to pick up any captures
  taken since it stopped. In Claude Code, you can also use
  `/see-what-i-see-watch resume`. (You can ask for a different idle limit.)
- **Codex** can keep watching after you close it, until you stop the watch or
  it reaches the idle limit.
- **Gemini CLI** can't run scripts in the background, so watching
  runs in the foreground.  Stop it by pressing *Escape*. Gemini also has a
  `/see-what-i-see-xtract` alias for `/see-what-i-see`. Gemini shows
  auto-completes in reverse alphabetical order, so this name surfaces first.
- Claude Code, Codex and Antigravity read capture files in place. Gemini copies
  them to a tmp directory first, to avoid permission issues reading
  files outside the workspace.

#### Generic skills for other tools

For other agentic tools that run skills, a client-agnostic set lives under [`skills/generic-skills/`](skills/generic-skills/). They're a hybrid of the per-client skills above that try to work generically for multiple tools. To install them, see
[Skills for other coding agents](#skills-for-other-coding-agents).

These can be customized to make skills optimized for other tools.

### MCP server (*Experimental*)

The MCP server [`@see-what-i-see/mcp-server`](https://www.npmjs.com/package/@see-what-i-see/mcp-server) exposes the same operations as the skills above, so they work in any MCP-aware client (Claude Desktop, Cursor, Zed, Continue, etc.) — not just Claude Code, Codex, Antigravity and Gemini CLI.

Prompts:

- `see-what-i-see` — read the latest capture
- `see-what-i-see-watch` — watch for new captures and describe each one
- `see-what-i-see-stop` — stop a running watch (uses the `stop_watch` tool)

An MCP watch shows on the *Capture* page like any other, and follows the same one-watch-per-directory rule. In clients that don't support resource subscriptions, a watch stops after 30 minutes with no captures or messages. You can ask the agent to resume it.

How the prompts surface depends on the client. Claude Code exposes them as `/mcp__see-what-i-see__see-what-i-see`, `/mcp__see-what-i-see__see-what-i-see-watch` and `/mcp__see-what-i-see__see-what-i-see-stop`; most other clients show MCP prompts in a picker UI.

Some clients support an MCP server's tools but not its prompts. If your client doesn't support these prompts automatically from the MCP server, they are also available as plain skills under [`skills/mcp/`](skills/mcp/) — install those skills and they'll drive the `see-what-i-see` MCP server's tools directly.

See the [npm page](https://www.npmjs.com/package/@see-what-i-see/mcp-server) for details.

## Installation

### Chrome web store

**[Install from the Chrome Web Store](https://chromewebstore.google.com/detail/seewhatisee/mdfeigicgahogllcdiibkeidfllhddae).**

> [!IMPORTANT]
> Turn on **Allow access to file URLs** on the extension's **Manage extension** page (`chrome://extensions`, then **Details**). It's required: the extension reads `log.json` to add each capture to it, and reads past capture records from files for the *History* page. File access is read-only. The extension shows how to enable it if it's off.

> [!TIP]
> Pin the extension on your toolbar using **Pin to toolbar** on the **Manage extension** page, or using the "Extensions" (puzzle piece) toolbar icon.

### Claude Code plugin

Add the marketplace and install the plugin:

```bash
/plugin marketplace add jshute96/SeeWhatISee-claude
/plugin install see-what-i-see@see-what-i-see-marketplace
```

This loads the released version of the Claude plugin from the [SeeWhatISee-claude](https://github.com/jshute96/SeeWhatISee-claude) GitHub repository.

#### Avoiding permission prompts (Optional)

`/see-what-i-see-watch` triggers a permission prompt when it reads screenshot files after a background notification.

Add this to `$HOME/.claude/settings.json` to avoid those prompts.

```json
{
  "permissions": {
    "allow": [
      "Read(~/Downloads/SeeWhatISee/**)"
    ]
  }
}
```

### Codex plugin

> [!NOTE]
> The Codex plugin is new and still under development. It hasn't been tested as
> much as the Claude Code plugin.

Add the marketplace and install the plugin:

```bash
codex plugin marketplace add jshute96/SeeWhatISee-codex
codex plugin add see-what-i-see@see-what-i-see-marketplace
```

This installs the released version from the
[SeeWhatISee-codex](https://github.com/jshute96/SeeWhatISee-codex) GitHub repository.

Then start a new Codex session. Codex skills start with `$`, like `/` in Claude
Code. Type `$see` to list these skills, and pick one.

- Watching only works in modes that can run scripts outside Codex's sandbox, such
  as **Ask for approval** or **Approve for me**. These might not be your default:
  in folders you haven't trusted, Codex starts in a mode that blocks watching.
  Use `/permissions` to switch modes, or use `$see-what-i-see` to read captures
  one at a time.
- To update, use `codex plugin marketplace upgrade see-what-i-see-marketplace`.
- To uninstall, use `codex plugin remove see-what-i-see@see-what-i-see-marketplace`.

### Antigravity plugin

Install straight from the release repo with the `agy` CLI:

```bash
agy plugin install https://github.com/jshute96/SeeWhatISee-antigravity
```

Antigravity doesn't update plugins installed this way. Run that same command
again to update, and `agy plugin uninstall see-what-i-see` to remove it.

Antigravity also discovers plugins by directory, so you can instead clone
[SeeWhatISee-antigravity](https://github.com/jshute96/SeeWhatISee-antigravity)
and symlink the clone to `~/.gemini/config/plugins/see-what-i-see` (all
workspaces) or `<workspace>/.agents/plugins/see-what-i-see` (one workspace).

### Gemini CLI extension

Install the Gemini extension:

```bash
gemini extensions install https://github.com/jshute96/SeeWhatISee-gemini
```

Add permissions in `$HOME/.gemini/settings.json` to avoid permission prompts:

```
{
  "tools": {
    "allowed": [
      "run_shell_command($HOME/.gemini/extensions/see-what-i-see/skills/see-what-i-see/scripts/copy-last-snapshot.sh)",
      "run_shell_command($HOME/.gemini/extensions/see-what-i-see/skills/see-what-i-see-watch/scripts/watch-and-copy.sh)",
      "run_shell_command($HOME/.gemini/extensions/see-what-i-see/skills/see-what-i-see-stop/scripts/stop.sh)",
      "run_shell_command($HOME/.gemini/extensions/see-what-i-see/skills/see-what-i-see-history/scripts/history.sh)",
      "run_shell_command($HOME/.gemini/extensions/see-what-i-see/skills/see-what-i-see-xtract/scripts/copy-last-snapshot.sh)"
    ]
  }
}
```

#### Manual install

If `gemini extensions install` directly from GitHub doesn't work, clone the release repo and install the extension from files.

```bash
git clone https://github.com/jshute96/SeeWhatISee-gemini.git
gemini extension install SeeWhatISee-gemini
```

### MCP server (*Experimental*)

Add this to your MCP client's config. The JSON shape is the same across most MCP-aware clients (only the config-file location varies):

```json
{
  "mcpServers": {
    "see-what-i-see": {
      "command": "npx",
      "args": ["-y", "@see-what-i-see/mcp-server"]
    }
  }
}
```

For Claude Code, this CLI command works (but the [plugin](#claude-code-plugin) is preferred):

```bash
claude mcp add see-what-i-see -- npx -y @see-what-i-see/mcp-server
```

See the [npm page](https://www.npmjs.com/package/@see-what-i-see/mcp-server) for per-client config-file paths and other details.

### Skills for other coding agents

For other agents, such as Cursor or OpenCode, install the
[generic skills](#generic-skills-for-other-tools) with
[`npx skills`](https://github.com/vercel-labs/skills), a tool that installs
skills into many coding agents. It needs [Node.js](https://nodejs.org/).

```bash
npx skills add https://github.com/jshute96/SeeWhatISee/tree/main/skills/generic-skills -g
```

- It asks which agents to install for. To choose them in the command instead, add
  `-a`, such as `-a cursor -a opencode`.
- Install all the skills, since they share scripts.
- Without `-g`, the skills are installed only for the current directory.
- To update, use `npx skills update -g`. To uninstall, use `npx skills remove -g`.
- For Claude Code, Codex, Antigravity and Gemini CLI, use the plugins above
  instead. Their watch skills are customized for those agents.

Some of the agent-specific skills may also work better than the generic skills in
other coding agents with similar features. You could try using the skill
directories from one of these instead:
[SeeWhatISee-claude](https://github.com/jshute96/SeeWhatISee-claude/tree/main/plugin/skills),
[SeeWhatISee-codex](https://github.com/jshute96/SeeWhatISee-codex/tree/main/plugin/skills),
[SeeWhatISee-antigravity](https://github.com/jshute96/SeeWhatISee-antigravity/tree/main/skills),
[SeeWhatISee-gemini](https://github.com/jshute96/SeeWhatISee-gemini/tree/main/skills).

See [Developing skills](#developing-skills) below for more details.

## Output files

Everything the extension writes lands under
`~/Downloads/SeeWhatISee/`. A capture produces one or more capture
files plus an updated `log.json`.

### Capture files

Each capture writes one or more of these, by filename prefix:

- `screenshot-<timestamp>.png` — the captured PNG (or JPG).
- `contents-<timestamp>.html` — the captured full-page HTML.
- `selection-<timestamp>.{html,txt,md}` — the captured text selection. Exactly one file per capture — the extension reflects the format the user picked (HTML fragment, plain text, or markdown).

A single Capture may include any subset of these (or
none — a URL-only record is valid). Filenames are pinned at capture
time so multiple saves within one run overwrite in place.

### `log.json`

Newline-delimited JSON (one record per line), grep-friendly history
of recent captures.

- Holds up to **100 recent** captures. Older records move into
  `history-<timestamp>.json` files alongside it, which the *History*
  page and the `/see-what-i-see-history` skill can read.
- `log.json` is the only copy of the log. Each capture appends to it,
  so hand edits are kept.
- Deleting `log.json` clears the log: the next capture starts a new
  one. The `history-*.json` files stay.
- Scripts read the last line of `log.json` to get the latest record.

### `log.json` record schema

Every record has `timestamp`. The remaining fields are optional, and only
present when that item was included or available.

- `timestamp` — ISO 8601 UTC timestamp of the capture.
- `screenshot` — present when a PNG screenshot was saved.
    - `filename` — filename of the PNG.
    - `hasHighlights` — `true` if the user added highlights.
    - `hasRedactions` — `true` if the user blacked out at least one region.
    - `isCropped` — `true` if the image was cropped to a user-selected region.
- `contents` — present when the full-page HTML was saved.
    - `filename` — filename of the HTML snapshot.
    - `isEdited` — `true` if the user edited the HTML content before saving.
- `selection` — present when the text selection was saved.
    - `filename` — filename of the selection file (`.html`, `.txt`, or `.md`).
    - `format` — one of `"html"`, `"text"`, `"markdown"`.
    - `isEdited` — `true` if the user edited the captured body before saving.
- `prompt` — user-entered prompt from the *Capture* page
  flow, giving instructions for agents on what to do with this capture.
- `url` — URL of the captured page.
- `title` — Title of the captured page.
- `imageUrl` — URL of a specific image the user captured on the page.

`filename` fields have file basenames in `log.json` in the `Downloads` folder.
The scripts that extract these records to pass to agents expand `filename` to hold absolute paths.

## Development

### Setup

This repo uses [pnpm](https://pnpm.io/) (a faster, disk-efficient npm
alternative). Install it once with `corepack enable pnpm`, then:

```bash
pnpm install
pnpm exec playwright install chromium
```

A `preinstall` guard rejects `npm install` / `yarn install` so the
lockfile can't drift.

### Developing skills

The `skills/` directory in this repository uses templates to generate similar skills tuned for different coding agents, and packaged for their plugin mechanisms. Adding more variations is possible.

The released skills are [linked above](#skills-for-other-coding-agents),
and how they differ per agent is under
[Per-agent differences](#per-agent-differences). These may work for
other coding agents too.

Send a PR if you get skills working for another tool.

### Building

```bash
pnpm run build        # one-shot build into dist/
pnpm run watch        # rebuild on TS changes
```

### Install Chrome extension from source

The extension builds in `dist/`.

In Chrome: open `chrome://extensions`, enable **Developer mode**, click **Load unpacked**, and select the `dist/` directory.

### Install Chrome extension from a release zip

1. Download `SeeWhatISee-extension-vX.Y.Z.zip` from the [Releases page](https://github.com/jshute96/SeeWhatISee/releases) and unzip it.
2. In Chrome: open `chrome://extensions`, enable **Developer mode**,
   click **Load unpacked**, and select the unzipped directory.

### Testing

```bash
pnpm test                  # validate skill templates, type-check the tests, run unit + MCP-server + Playwright e2e tests
pnpm run test:skills       # validate skill templates only (fast, no build)
pnpm run typecheck:tests   # type-check the tests/ TypeScript tree only (fast, no build)
pnpm run test:e2e          # run Playwright e2e tests only
pnpm run test:headed       # same as test:e2e, with a visible browser
pnpm run test:unit         # run the HTML→markdown converter unit tests
pnpm run test:mcp-server   # run the MCP server's tests (in-memory transport)
```

The tests load the unpacked extension from `dist/` and drive it by
calling capture functions on the background service worker — Playwright
can't click the browser toolbar, so each capture mode is also exposed
on `self.SeeWhatISee` for test/console access.

#### Ask live tests

The live tests check the **Ask** buttons against the real Claude, Claude Code, Gemini, ChatGPT and Google sites. They aren't part of `pnpm test`.

```bash
scripts/open-test-browser.sh     # launch the test browser, then log in to each site once
pnpm run test:live               # run all live tests
pnpm run test:live-chatgpt       # run one site's tests (also test:live-claude, -claude-code, -gemini, -google)
```

The tests send real prompts from your accounts. See [docs/ask-live-tests.md](docs/ask-live-tests.md) for one-time setup and troubleshooting.

### Updating the Claude plugin in marketplace

The plugin won't update if the version is the same.

To make an update possible, bump `plugins[0].version` in `skills/release-claude/.claude-plugin/marketplace.json`. That's the field Claude Code uses for cache invalidation on this relative-path plugin; `plugin.json` intentionally has no `version` field. See `docs/claude-plugin.md` for the full story.

Users still need to run `/plugin marketplace update` followed by `/plugin` to pick up the new version — third-party marketplaces do not auto-update on startup.

Release new versions to users by running `skills/copy-claude-plugin-release.sh`, which mirrors `skills/release-claude/` — the plugin, the marketplace catalog, and the release repo's README and other files — into the sibling [SeeWhatISee-claude](https://github.com/jshute96/SeeWhatISee-claude) release repo. Commit and push that repo to publish.

The other clients have the equivalent scripts: `skills/copy-antigravity-plugin-release.sh` for [SeeWhatISee-antigravity](https://github.com/jshute96/SeeWhatISee-antigravity), `skills/copy-codex-plugin-release.sh` for [SeeWhatISee-codex](https://github.com/jshute96/SeeWhatISee-codex), and `skills/copy-gemini-extension-release.sh` for [SeeWhatISee-gemini](https://github.com/jshute96/SeeWhatISee-gemini).

### Running the Claude plugin locally

For local development, a plugin directory can be set manually:

```bash
claude --plugin-dir $(pwd)/skills/release-claude/plugin
```

(The repo also auto-discovers the plugin via `.claude/skills/` symlinks, so running `claude` from inside this checkout normally works without the flag.)

### Reading captures from the CLI

```bash
scripts/SeeWhatISee.py                          # print the latest capture record
scripts/SeeWhatISee.py --watch                  # wait for the next capture, print it, exit
scripts/SeeWhatISee.py --watch --loop           # keep printing captures until ^C
scripts/SeeWhatISee.py --stop                   # stop a watcher started from another shell
```

A second `--watch` on the same directory takes over from the first — so
starting one from a shell stops an agent's `/see-what-i-see-watch` loop.
Add `--no-lockfiles` to watch alongside it instead.

The capture history — `log.json` plus the older `history-*.json`
files — can be listed and filtered too:

```bash
scripts/SeeWhatISee.py --limit 5                # the 5 most recent captures
scripts/SeeWhatISee.py --all                    # every capture, oldest first
scripts/SeeWhatISee.py --search "release notes" # match url, title, or prompt
scripts/SeeWhatISee.py --filter_site github.com # match the site
scripts/SeeWhatISee.py --filter_time yesterday  # a date, time, or range
scripts/SeeWhatISee.py --help                   # every action and option
```

A filter with no `--all` / `--limit` shows the 10 most recent matches.

`scripts/SeeWhatISee.py --list-unlinked-files` lists the files in the
capture directory that no capture in the history refers to.

### MCP server

`mcp-server/` holds a TypeScript MCP server that exposes the same captures the skills do (`get_latest`, `watch`, `stop_watch`) plus resources — captured files are readable as `file://` resources (discovered via the `resource_link`s in tool results) and a subscribable stream that pushes notifications when new captures arrive. It's a separate package, wired into the root install as a pnpm workspace, so the root `pnpm install` covers it.

Design doc: `docs/mcp-server.md`.

Build the single-file bundle:

```bash
pnpm run build:mcp-server
```

That produces `mcp-server/dist/seewhatisee-mcp.js` — a single bundled Node script with a `#!/usr/bin/env node` shebang, ready to run.

#### Try it with the MCP Inspector

The fastest way to poke at the server is the official inspector — a local web UI that lists tools, lets you call each one with form-filled args, reads/subscribes to resources, and renders prompts:

```bash
pnpm dlx @modelcontextprotocol/inspector node "$(pwd)/mcp-server/dist/seewhatisee-mcp.js"
```

#### Try it in Claude Code

Register the bundled server with Claude Code (absolute path required):

```bash
claude mcp add see-what-i-see -- node "$(pwd)/mcp-server/dist/seewhatisee-mcp.js"
```

Inside any Claude Code session after that, the `get_latest` / `watch` / `stop_watch` tools are callable directly, captured files are readable as `file://` resources, and the `see-what-i-see` / `see-what-i-see-watch` / `see-what-i-see-stop` prompts show up in the slash-command picker.

#### Tests

```bash
pnpm run test:mcp-server
```

End-to-end tests use the SDK's in-memory transport — no subprocess, no stdio framing, just a `Client` and `Server` linked inside one Node process.

#### Making an npm release of the MCP server

```bash
scripts/release-mcp-server.sh patch              # 0.1.0 → 0.1.1, GH release as draft
scripts/release-mcp-server.sh minor              # 0.1.0 → 0.2.0
scripts/release-mcp-server.sh patch --publish    # publish the GH release immediately
scripts/release-mcp-server.sh patch --no-gh-release   # npm-only release, skip GH
```

Bumps `mcp-server/package.json`, runs tests + build, commits, tags as `mcp-server-vX.Y.Z`, publishes to npm, pushes, and (by default) drafts a GitHub release. Requires `pnpm login` and `gh auth login` first. See the script header for the rollback recipe if `pnpm publish` fails after the local commit lands.

The first publish — to register the name on npm — is manual: `cd mcp-server && pnpm publish`. Subsequent releases use this script.

### Building a Chrome extension release

Cut a Chrome extension release with `scripts/release-extension.sh`
(tag `extension-vX.Y.Z`). The `extension-` prefix leaves room for
separate release tracks for skills and plugins.

1. Bump the version in **both** `package.json` and `src/manifest.json`
   to the same value, and commit.
2. From a clean `main`, run:
   ```bash
   scripts/release-extension.sh             # draft (default)
   scripts/release-extension.sh --publish   # publish immediately
   ```

The script verifies the versions match, the `main` branch is clean, and the
tag is unused; then builds + zips the extension as
`/tmp/SeeWhatISee-extension-vX.Y.Z.zip`, creates and pushes an annotated tag,
and calls `gh release create` with auto-generated notes and the zip
attached. The default is a draft so you can review and publish from the
GitHub UI.

### Code layout

- `src/` — TypeScript sources and `manifest.json`:
  - `src/background/` — MV3 service-worker modules.
  - `src/ask/` — Ask-flow logic on the SW side.
  - `src/capture/` — SW-side "save a thing" pipeline.
  - `src/capture-page/` — Capture-page controller submodules.
  - `src/icons/` — toolbar action icons and provider brand logos.
- `dist/` — built extension (gitignored, loaded unpacked into Chrome)
- `scripts/build.mjs` — build script (cleans `dist/`, copies icons and
  manifest, runs `tsc`)
- `skills/` — Common templates for the per-client skills, and update
  scripts. Each `skills/release-<client>/` is a complete image of a
  release repo, copied out to it by `skills/copy-release.sh`:
  - `skills/release-claude/` → [SeeWhatISee-claude](https://github.com/jshute96/SeeWhatISee-claude)
  - `skills/release-gemini/` → [SeeWhatISee-gemini](https://github.com/jshute96/SeeWhatISee-gemini)
  - `skills/release-antigravity/` → [SeeWhatISee-antigravity](https://github.com/jshute96/SeeWhatISee-antigravity)
  - `skills/release-codex/` → [SeeWhatISee-codex](https://github.com/jshute96/SeeWhatISee-codex)
- `mcp-server/` — standalone TS MCP server (pnpm workspace) that exposes
  captures over the Model Context Protocol; bundled to a single
  `dist/seewhatisee-mcp.js` for distribution
- `tests/e2e/` — Playwright tests
- `tests/fixtures/extension.ts` — fixture that loads the extension and
  exposes its service worker
- `docs/` — design docs and the file index

## License

The extension itself is MIT-licensed (see `LICENSE`). Bundled
third-party assets and their licenses are listed in
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
