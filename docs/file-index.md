# File Index

One-line descriptions of every source file, grouped by directory.

## Root Files

| File | Description |
|------|-------------|
| `README.md` | Primary project documentation: setup, usage, commands |
| `privacy_policy.md` | User-facing privacy policy linked from the Chrome Web Store listing |
| `THIRD_PARTY_NOTICES.md` | Attribution + license terms for bundled third-party assets — provider brand logos (Claude / Gemini / ChatGPT / Google) |
| `CLAUDE.md` | Guidance for AI agents working in this repository |
| `package.json` | Node project manifest, scripts, devDependencies |
| `pnpm-lock.yaml` | pnpm lockfile (auto-generated) |
| `pnpm-workspace.yaml` | pnpm workspace members and the allowlist of dependency build scripts |
| `tsconfig.json` | TypeScript compiler config for the extension build |
| `tsconfig.tests.json` | Type-check-only config covering the `tests/` TypeScript tree and the Playwright configs |
| `playwright.config.ts` | Playwright test runner config (default e2e suite) |
| `playwright.config.live.ts` | Playwright config for the live-provider suite (Claude / Gemini / ChatGPT / Google) — opt-in only |
| `.gitignore` | Git ignore rules |
| `.gitattributes` | Keeps LF line endings on every platform |

## GitHub Actions (`.github/`)

| File | Description |
|------|-------------|
| `.github/workflows/test.yml` | Runs the test suite on Linux, macOS and Windows for each push to `main` and pull request, or part of it by hand |

## Local Claude Config (`.claude/`)

| File | Description |
|------|-------------|
| `.claude/settings.json` | Local dev settings — Bash permissions for the plugin scripts and `pnpm test` commands |
| `.claude/skills` | Symlink to `skills/release-claude/plugin/skills/`, so every plugin skill loads in this repo |

## Local Gemini Config (`.gemini/`)

| File | Description |
|------|-------------|
| `.gemini/skills` | Symlink to `skills/release-gemini/skills/`, so the Gemini CLI loads them in this repo |

## Claude Commands (`.claude/commands/`)

| File | Description |
|------|-------------|
| `.claude/commands/codereview.md` | `/codereview` slash command — launches a background review subagent |
| `.claude/commands/pushreview.md` | `/pushreview` slash command — codereview then commit + push if clean |
| `.claude/commands/test-markdown-converter.md` | `/test-markdown-converter` slash command — tests the HTML→markdown converter against URLs / HTML files via parallel background agents |

## Skill Templates (`skills/`)

Source of truth for the skill bundles: the templates, wrapper scripts
and backend listed in this section and the next. Everything under a
bundle dir is generated from them, except the bundle's own manifest.

| File | Description |
|------|-------------|
| `skills/generate-skills.py` | Generator/validator — its `PAIRS` table maps every source below to the bundle files it generates |
| `skills/SeeWhatISee.py` | Canonical unified backend (stdlib-only Python: `--get-latest` / `--all` / `--limit` / `--watch` / `--stop` / `--list-unlinked-files` actions); generator copies it verbatim into each skill bundle |
| `skills/record-common.template.md` | Shared block describing the capture-record shape (fields + flags), embedded by `json-record` and `mcp-record` via `[[...]]` |
| `skills/json-record.template.md` | Shell-skill record block: includes `record-common.template.md` then the filename-based artifact tail |
| `skills/mcp-record.template.md` | MCP-prompt record block: includes `record-common.template.md` then the `resource_link` artifact tail |
| `skills/history-usage.template.md` | Shared block on searching the capture history — flags, and the list / narrow / act phases |
| `skills/windows-script.template.md` | Shared block on running the wrappers through Git Bash from PowerShell |
| `skills/windows-script.claude.template.md` | Claude's version, for its `Bash` tool |
| `skills/process.template.md` | Shared block on how to process a capture record (used by both shell and MCP skills) |
| `skills/claude.see.md` | Claude's `see-what-i-see` — reads the latest capture in place |
| `skills/claude.watch.md` | Claude's `see-what-i-see-watch` — streaming watcher driven by the `Monitor` tool |
| `skills/claude.stop.md` | Claude's `see-what-i-see-stop` |
| `skills/claude.history.md` | Claude's `see-what-i-see-history` |
| `skills/gemini.see.md` | Gemini's `see-what-i-see` — copies files into the workspace tmp dir first |
| `skills/gemini.watch.md` | Gemini's `see-what-i-see-watch` — foreground loop, one blocking run per capture |
| `skills/gemini.stop.md` | Gemini's `see-what-i-see-stop` — stops the iteration a watch loop is waiting in |
| `skills/gemini.history.md` | Gemini's `see-what-i-see-history` — adds the `--copy` opt-in for the tmp dir |
| `skills/gemini.xtract.md` | Gemini's `see-what-i-see-xtract` alias — same body as `gemini.see.md`, surfaces first in autocomplete |
| `skills/mcp-server.see.md` | MCP-driven `see-what-i-see` — also the server's prompt body |
| `skills/mcp-server.watch.md` | MCP-driven `see-what-i-see-watch` — also the server's prompt body |
| `skills/mcp-server.stop.md` | MCP-driven `see-what-i-see-stop` — calls the `stop_watch` tool; also the server's prompt body |
| `skills/generic.see.md` | Client-agnostic `see-what-i-see`; also used by Antigravity |
| `skills/generic.watch.md` | Client-agnostic `see-what-i-see-watch` — streaming, or a single-shot loop |
| `skills/generic.stop.md` | Client-agnostic `see-what-i-see-stop` |
| `skills/generic.history.md` | Client-agnostic `see-what-i-see-history`; also used by Antigravity |
| `skills/antigravity.watch.md` | Antigravity's `see-what-i-see-watch` — single-shot loop, each run backgrounded |
| `skills/antigravity.stop.md` | Antigravity's `see-what-i-see-stop` |
| `skills/README.md` | Orientation for this directory — what each subdir is, the file-name patterns, and the generate/publish commands |
| `skills/codex.see.md` | Codex's `see-what-i-see` |
| `skills/codex.watch.md` | Codex's `see-what-i-see-watch` — background watcher that messages the session |
| `skills/codex.stop.md` | Codex's `see-what-i-see-stop` |
| `skills/codex.history.md` | Codex's `see-what-i-see-history` |
| `skills/codex-script.template.md` | Shared block on running a script in Codex: absolute path, and judging by exit code |
| `skills/codex-escalate.template.md` | Shared block on running a script outside Codex's sandbox |
| `skills/diff-skills-templates.sh` | Dev helper — opens `meld` on the see/watch/stop/history template pairs for two named clients |
| `skills/diff-claude-gemini.sh` | Dev helper — shorthand for `diff-skills-templates.sh claude gemini` |
| `skills/copy-release.sh` | Mirrors `skills/release-<client>/` entry-for-entry onto `../SeeWhatISee-<client>/` (subdirs rsync --delete; top-level files copy without --delete; bails if release repo missing) |
| `skills/copy-claude-plugin-release.sh` | Wrapper — `copy-release.sh claude` |
| `skills/copy-gemini-extension-release.sh` | Wrapper — `copy-release.sh gemini` |
| `skills/copy-antigravity-plugin-release.sh` | Wrapper — `copy-release.sh antigravity` |
| `skills/copy-codex-plugin-release.sh` | Wrapper — `copy-release.sh codex` |

## Shared Wrapper Scripts (`skills/wrappers/`)

Canonical wrapper scripts, propagated verbatim into the bundles by
`skills/generate-skills.py`. Edit these, never the copies under a bundle dir.
A `.gemini.` in the name means only Gemini uses it — those can't be shared
because they pass `--gemini` and `--copy`.

| File | Description |
|------|-------------|
| `skills/wrappers/SeeWhatISee.sh` | Finds Python 3 and runs the `SeeWhatISee.py` beside it; every other wrapper goes through it |
| `skills/wrappers/get-latest.sh` | Runs `SeeWhatISee.py --get-latest` |
| `skills/wrappers/stop.sh` | Runs `SeeWhatISee.py --stop` |
| `skills/wrappers/watch.sh` | Runs `SeeWhatISee.py --watch --loop` — streaming watcher |
| `skills/wrappers/watch.codex.sh` | Runs `SeeWhatISee.py --watch --loop --codex-queue --idle-minutes 120` — streaming watcher that messages the Codex session |
| `skills/wrappers/watch-once.sh` | Runs `SeeWhatISee.py --watch --catch-up-one` — one record per run |
| `skills/wrappers/history.sh` | Forwards history flags to `SeeWhatISee.py`; refuses a run with no count or filter |
| `skills/wrappers/copy-last-snapshot.gemini.sh` | Runs `SeeWhatISee.py --gemini --get-latest --copy` — copies files to where Gemini can read them |
| `skills/wrappers/watch-and-copy.gemini.sh` | Runs `SeeWhatISee.py --gemini --watch --catch-up-one --copy` (one record per invocation) |
| `skills/wrappers/history.gemini.sh` | Does the same as `history.sh`, and passes `--gemini` so that `--copy` is accepted |
| `skills/wrappers/xtract-copy-last-snapshot.gemini.sh` | `exec`s the sibling `see-what-i-see` skill's `copy-last-snapshot.sh` so the xtract alias shares one implementation |

## Release Images (`skills/release-<client>/`)

One directory per release repo, each a complete image of it — mirrored
entry-for-entry onto the release-repo root by
`skills/copy-release.sh`. The image is the source of truth for
*everything* in the release repo, hand-written files included.

| Image | Release repo | Manifest |
|-------|--------------|----------|
| `skills/release-claude/` | `SeeWhatISee-claude` | `plugin/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` |
| `skills/release-gemini/` | `SeeWhatISee-gemini` | `gemini-extension.json` |
| `skills/release-antigravity/` | `SeeWhatISee-antigravity` | `plugin.json` |
| `skills/release-codex/` | `SeeWhatISee-codex` | `plugin/plugin.json`, `.agents/plugins/marketplace.json` |
| `skills/generic-skills/` | none — installed from this repo with `npx skills` | — |

The hand-written files each image carries alongside its skill bundle:

| File | Description |
|------|-------------|
| `skills/release-*/README.md` | The release repo's user-facing README — install and usage for that client |
| `skills/release-*/LICENSE` | MIT license text, same in every image |
| `skills/release-*/.gitignore` | The release repo's ignore rules (not the dev repo's) |
| `skills/release-*/.gitattributes` | The release repo's line endings, same in every image |
| `skills/release-*/AGENTS.md` | Release-repo agent notes — it's a mirror, don't edit there, file issues upstream, plus that client's specifics |
| `skills/release-*/CLAUDE.md` | Symlink to that image's `AGENTS.md` — Claude Code doesn't read `AGENTS.md`, other agents do |
| `skills/release-claude/.claude/settings.json` | Release repo's local-dev shim — bypasses the installed plugin, allows the skill scripts |
| `skills/release-claude/.claude/skills` | Symlinks to `plugin/skills/*`, so a clone of the release repo loads the local skills |
| `skills/release-gemini/install-skills.sh` | Release repo's installer for users who copy skills in by hand |

Every skill bundle has the same shape, and **everything in it except
the manifest and the files above is generated**:

```
<manifest>
skills/<skill>/SKILL.md                        ← skills/*.md templates
skills/<skill>/scripts/*.sh                    ← skills/wrappers/*.sh
skills/see-what-i-see/scripts/SeeWhatISee.py   ← skills/SeeWhatISee.py
```

- Which source feeds which target is the `PAIRS` table at the top of
  `skills/generate-skills.py` — the generator's source-to-target map.
  It is not repeated here; that would be a second copy to keep in sync.
- Which skills a bundle ships, and how each client's version differs,
  is [`cli_commands.md`](cli_commands.md).
- Adding or removing a *source* file means a row above. Adding a
  generated copy means a `PAIRS` entry, not an index row.

## MCP Skills (`skills/mcp/`)

Generated like the bundles (from `skills/mcp-server.*.md`), but not a
release tree: these drive the MCP server's tools, and
`mcp-server/build-prompts.mjs` inlines the same files as the server's
`see-what-i-see` / `see-what-i-see-watch` prompt bodies. Installable as
plain skills for clients that support MCP tools but not prompts.

## MCP Server (`mcp-server/`)

Standalone TypeScript MCP server. Exposes the same captures as
`SeeWhatISee.py`, plus a subscribable `seewhatisee://captures/stream`.
Own `package.json` (pnpm workspace), bundled to a single
`dist/seewhatisee-mcp.js`. Not part of the extension build.

| File | Description |
|------|-------------|
| `mcp-server/package.json` | Package manifest — `@see-what-i-see/mcp-server`, `bin: seewhatisee-mcp`, publish metadata, build / test / pack scripts |
| `mcp-server/README.md` | npm-registry-facing README — install snippets per MCP client, tools / resources / prompts list |
| `mcp-server/tsconfig.json` | TypeScript config for the server (ES2022, strict, output to `dist/`) |
| `mcp-server/bundle.mjs` | esbuild step that bundles `src/cli.ts` + deps into `dist/seewhatisee-mcp.js` with a node shebang |
| `mcp-server/build-prompts.mjs` | Reads `../skills/mcp/*/SKILL.md` (frontmatter + body), emits `src/prompts.generated.ts` for tsc / bundle to consume |
| `mcp-server/src/server.ts` | Server factory, source-dir resolution, log.json reader and shared change watcher; tools + `file://` file resources + prompt handlers |
| `mcp-server/src/watch-session.ts` | The server's half of the watch protocol — publishes its watch session, answers stop requests, steps aside when displaced |
| `mcp-server/src/cli.ts` | Bin entrypoint — argv parsing (`--directory`, `--no-lockfiles`, `--help`), source-dir resolution, stdio transport, exit on client disconnect |
| `mcp-server/tests/resolve.test.mjs` | Unit tests for `resolveSourceDir` — explicit override, cwd vs home precedence, default fallback, config-file parsing |
| `mcp-server/tests/server.test.mjs` | End-to-end tests covering every tool, the subscribable resource, prompts and exit on disconnect; mostly via `InMemoryTransport` |

## Extension Source (`src/`)

- **`src/` (top level)** — entry-point files and pure shared helpers.
- **`src/background/`** — MV3 service-worker modules.
- **`src/ask/`** — Ask-flow logic on the SW side.
- **`src/capture/`** — SW-side "save a thing" pipeline.
- **`src/capture-page/`** — Capture-page controller submodules.
- **`src/icons/`** — toolbar action icons and provider brand logos.

### Top-level (`src/`)

| File | Description |
|------|-------------|
| `src/manifest.json` | Manifest V3 manifest, copied verbatim into `dist/` |
| `src/background.ts` | MV3 service worker entrypoint — wires Chrome event listeners to the modules under `src/background/` and exposes `self.SeeWhatISee` for tests |
| `src/capture.ts` | Capture entry points (`captureVisible`/`savePageContents`/`captureSelection`/`captureBothToMemory`/`captureBothToMemoryWithTab`/`scrapeSelection`), record types, `recordDetailedCapture` + `saveCapture` — orchestrates the submodules under `src/capture/` |
| `src/capture.html` | Capture page — page-card, save options, edit dialogs, prompt, drawing-tool palette + image overlay; stale-load error pane when opened without a SW session |
| `src/capture-page.ts` | Controller for `capture.html`: page-card, prompt, save options, Copy-filename clipboard, Edit dialogs, More… menu, bake-in — orchestrates the submodules under `src/capture-page/` |
| `src/ask-inject.ts` | MAIN-world helpers (clear composer, attach files, type prompt, click submit) callable via a `window.postMessage` bridge from the widget; chip-count gate per call |
| `src/ask-widget.ts` | ISOLATED-world status widget — drives the inject via a postMessage bridge, renders per-item rows with retry, copy-to-clipboard recovery |
| `src/scrape-page-state.ts` | Self-contained page-context worker (HTML + selection scrape) injected into tabs via `executeScript` and reused by tests |
| `src/markdown.ts` | Pure HTML → markdown + HTML → text converter plus markdown-source detection (selection capture + paste) |
| `src/shrink.ts` | Pure pixel-buffer operator that tightens a rectangle around its content — backs the Capture-page Shrink menu item |
| `src/url-helpers.ts` | Pure URL helpers (no DOM) — `firstUrlSegment` with 20-char truncation, `excludedSuffix` for the Ask menu's disabled-tab annotation |
| `src/options.html` | Extension options page — Ask provider settings, Save-checkbox defaults, Click / Double-click radios per selection state, hotkey display |
| `src/options.ts` | Controller for `options.html`: fetches state from the SW, renders all sections, multi-line hotkey cells, immediate + delayed action sections, saves via `setOptions` |
| `src/history.html` | Capture history page — a searchable, newest-first table of captures, recent ones plus older history files |
| `src/history.ts` | Controller for `history.html`: reads the on-disk log and history files, renders rows, search, Restore / Reopen / Delete row actions, toolbar actions |
| `src/shared-styles.css` | Styles shared by every extension page — `capture.html`, `options.html`, `history.html` |
| `src/offscreen.html` | Hidden offscreen document that hosts the clipboard-write helper for the service worker |
| `src/offscreen.ts` | Receives `offscreen-copy` messages from the SW and writes their text to the clipboard via `execCommand('copy')` |

### Background SW modules (`src/background/`)

| File | Description |
|------|-------------|
| `src/background/error-reporting.ts` | Capture-failed-page error surface: `runWithErrorReporting`, `reportCaptureError`, `friendlyErrorMessage`, unhandled-rejection suppression |
| `src/background/open-tab.ts` | Shared tab placement next to an opener (same normal window, right of it, `openerTabId`) with an unplaced-tab fallback |
| `src/background/session-quota.ts` | Pre-flight `chrome.storage.session` quota check + size-aware error formatter shared by the Capture, Upload, and Ask write paths |
| `src/background/capture-actions.ts` | `CAPTURE_ACTIONS` table — base actions × delays, the `captureUrlOnly` / `saveDefaults` / `captureAll` shortcuts, delay/title helpers |
| `src/background/default-action.ts` | Click + Double-click defaults (with/without selection), `handleActionClick` dispatcher, `runDblDefault`, `getDefaultActionTooltip` builder |
| `src/background/tooltip.ts` | Pure toolbar-tooltip layout — single-line `Save X or Y` row collapse + `saveDefaultsMenuTitle` shared with the menu side |
| `src/background/menu-hint.ts` | Pure menu-hint composition — `rowScope`, `buildRowGroup`, `buildMenuHint`; extracted for unit-testability without the chrome.* import chain |
| `src/background/context-menu.ts` | Right-click menu: `installContextMenu`, hotkey-aware title refresh, More-submenu utilities (copy-last filenames, offscreen clipboard) |
| `src/background/capture-details.ts` | Capture-page flow — per-tab session, `ensure*Downloaded` cache, multi-capture bump, HTML compression + size caps, `runtime.onMessage` handlers |
| `src/background/last-capture.ts` | Single-slot `lastCapture` session-storage — promote-on-close, restore-on-menu-click, quota relief helpers |
| `src/background/annotation-clipboard.ts` | Session-storage slots behind the Capture page's Copy / Paste / Import annotations items — payload shape, validation, last-closed-capture mirror |
| `src/background/capture-page-defaults.ts` | Stored Capture-page settings — Save-checkbox defaults, default button, Prompt Enter behavior; shape + normalize/get/set |
| `src/background/history-page.ts` | SW side of the History page — opening/reusing its tab, its message handlers, the restorable-capture push, and the Reopen / Delete relays |
| `src/background/options.ts` | SW-side options-page wire — `runtime.onMessage` handlers for `getOptionsData` / `setOptions` |

### Ask flow, SW side (`src/ask/`)

| File | Description |
|------|-------------|
| `src/ask/index.ts` | Ask flow orchestration — `sendToAi`, `listAskProviders`, `resolveAsk` (default destination + stale-pin detection), `installAskMessageHandler`; pins last destination in `chrome.storage.session` |
| `src/ask/providers.ts` | Provider registry types and the `ASK_PROVIDERS` array |
| `src/ask/settings.ts` | User-facing Ask provider preferences — per-provider enabled flags + default provider; normalize/get/set with auto-shift on disable |
| `src/ask/claude.ts` | Claude provider data — URLs, ranked selectors, and a `urlVariants` entry for the image-only `/code` (Claude Code) sub-page |
| `src/ask/gemini.ts` | Gemini provider data — adds `preFileInputClicks` since Gemini's file input is created on-demand by its upload menu |
| `src/ask/chatgpt.ts` | ChatGPT provider data — the file input is in the initial DOM so no preFileInputClicks; declares `attachmentPreview` for chip-count verification; `maxAttachmentCount: 2` reflects the composer's per-turn cap |
| `src/ask/google.ts` | Google Search provider — `newTabOnly` (no pinning), image-only via `acceptedAttachmentKinds`, types into the search textarea and submits to `/search` |
| `src/ask/widget-store.ts` | `chrome.storage.session` wrapper for the in-page Ask widget — record per destination tabId with overall status, per-item state, payload, plus tab-removal cleanup |

### Capture hub (`src/capture/`)

| File | Description |
|------|-------------|
| `src/capture/types.ts` | Wire-format types and constants shared across the capture pipeline (`CaptureRecord`, `InMemoryCapture`, `SelectionFormat`, `SELECTION_EXTENSIONS`, `noSelectionContentMessage`, …) — imported by `capture.ts`, the sibling submodules, and SW consumers without going through the hub |
| `src/capture/packed-text.ts` | Transparent gzip+base64 packing for large text bodies bound for session storage — `packText`/`unpackText`, `originalByteLength`/`storedLength`/`isEmptyText`/`isBlankText` |
| `src/capture/html-header.ts` | Header lines for captured HTML: Chrome's `saved from url=` comment on page HTML, the page's doctype on selection HTML |
| `src/capture/recompress.ts` | Capture-time PNG→JPEG recompress (`maybeRecompressLargeScreenshot`) + threshold consts + `_setLargeScreenshotThresholdForTest` |
| `src/capture/downloads.ts` | Every write that lands a capture file on disk (awaited to completion, failures named), plus the helpers for finding and probing those files again, including the history index |
| `src/capture/log-store.ts` | The capture log: the `log.json` file on disk, the `history-*.json` files older records move into, and the last-capture session note |
| `src/capture/delete-capture.ts` | Deleting one capture from the History page: its files off disk, then a `log.json` tombstone or history-file drop |
| `src/capture/log-reconcile.ts` | Works out what `log.json` holds before a capture overwrites it — the `file://` read, deleted-vs-unreadable; `LogWriteFailedError` |
| `src/capture/file-access.ts` | The required "Allow access to file URLs" toggle — `requireFileAccess` gate, its error, and the settings-page opener |
| `src/capture/file-access-dialog.ts` | The "file access required" dialog the Capture and History pages open when the toggle is off |
| `src/capture/watch-status.ts` | Watch-script stop protocol — reads the watch session's `.watch-status.json`, writes the `watch-stop.json` request |
| `src/capture/target-tab.ts` | Picks which tab a capture targets — prefers the gesture's own tab over Chrome's unreliable last-focused-window bookkeeping |
| `src/capture/image-source.ts` | Image-source capture paths — `captureImageToMemory`/`captureImageAsScreenshot`/`captureImageTabToMemory`/`probeActiveTabImage`/`fetchImageBytes`, image MIME tables, `imageExtensionFor` |

### Capture-page modules (`src/capture-page/`)

| File | Description |
|------|-------------|
| `src/capture-page/paste.ts` | Capture-page rich-text paste — `attachHtmlAwarePaste` (text/html → markdown or HTML-source), highlighter / markdown detection, nbsp normalization |
| `src/capture-page/ask.ts` | Capture-page Ask flow — `initAsk(ctx)`: split-button label refresh, destination menu, per-provider buttons, payload build, send + pre-send guards (destination kinds/count, text size), cross-tab storage listener |
| `src/capture-page/zoom.ts` | Capture-page Image fit / Zoom / Pan — `initZoom(ctx)`: Fit + continuous-scale sizing, zoom menu, wheel / pinch / key zoom, drag pan with box snap + arrow-key nudge |
| `src/capture-page/drawing.ts` | Capture-page highlight overlay — `initDrawing(ctx)`: edits / history / polyline / boxDrag state, snap-to (incl. `panSnapRects` for pan snap), render, drawViewportEdges, Shrink + View cropped + Convert last box (shared target/label rule) + annotation Copy / Paste / Import (More menu), tool palette; bake helpers (`hasBakeableEdits`, `editFlags`, `activeCrop`, `arrowBarbs`, `pctRectToPixels`) and `__seeState` hooks exported for main |
| `src/capture-page/edit-dialog.ts` | Capture-page Edit dialogs — `initEditDialogs(ctx)` builds the per-kind catalog (HTML / selection HTML / text / markdown), wires Edit/Preview, Save, Cancel, Download; `anyModalDialogOpen()` for the page-wide Alt-shortcut suspend |
| `src/capture-page/upload.ts` | Capture-page upload landing — `handleUploadFlow(ctx)`: wires the file picker, validates / decodes / sends `initializeUploadSession`, scrubs `?upload=true` from the URL, hands off to the caller for re-load |
| `src/capture-page/menu-popover.ts` | `createMenuPopover(...)` — shared open / close / Escape / outside-click behaviour plus slide-up-to-fit placement (re-run on resize) for the Capture column's Zoom and More… popovers |
| `src/capture-page/alt-keys.ts` | `altShortcutKey(e)` — the key of an Alt shortcut, including on a Mac where Option changes `e.key`; also `isMacPlatform` |
| `src/capture-page/menu-keys.ts` | `createMenuKeyNav(...)` — arrow / Home / End / Enter navigation shared by the Zoom, More… and Ask menus, plus `isKeyboardClick` / `isTextEntry` |
| `src/capture-page/undo-scope.ts` | `initUndoScope(ctx)` — routes `Ctrl+Z` / `Ctrl+Y` to the image edits or the prompt's text undo, by the half of the page the user last worked in |
| `src/capture-page/watch-status.ts` | `initWatchStatus(ctx)` — the running-watch indicator with its Stop and Pause buttons, refreshed when the page comes back to the front |
| `src/capture-page/pills.ts` | Capture-page Image / HTML / Selection size pills — `initPills(ctx)`, per-pill refreshers + `setScreenshotErrored`, `formatBytes`, `composeImageBadgeText`; image pill includes live cropped-dim updates from a crop drag |
| `src/capture-page/save-as.ts` | Capture-page per-row Save-as buttons + drawing-palette Copy-image / Save-image — `initSaveAs(ctx)`, plus `downloadEditableAs` shared with the in-dialog Download button in edit-dialog.ts |

### Icons (`src/icons/`)

| File | Description |
|------|-------------|
| `src/icons/icon-{16,48,128}.png` | Toolbar action icons |
| `src/icons/{claude.svg,gemini.svg,chatgpt.ico,google.ico}` | Provider brand logos used by the Capture page's per-provider Ask buttons (favicon-only squares) |

## Scripts (`scripts/`)

| File | Description |
|------|-------------|
| `scripts/build.mjs` | Cleans `dist/`, copies vendor scripts + theme, classic-wraps codejar, then runs `tsc` |
| `scripts/ci-selected-tests.mjs` | Runs the test files, names and repeats picked for a GitHub Actions run started by hand |
| `scripts/_release-common.sh` | Sourced helpers for release scripts — preflight checks, notes composition, leftover source-archive cleanup |
| `scripts/release-extension.sh` | Cuts a GitHub release for the Chrome extension (tag `extension-vX.Y.Z`); builds the zip and runs `gh release create` (draft by default) |
| `scripts/release-mcp-server.sh` | Cuts an `@see-what-i-see/mcp-server` npm release (tag `mcp-server-vX.Y.Z`); drafts a matching GH release |
| `scripts/zip_extension.sh` | Builds + zips `dist/` to `/tmp/SeeWhatISee.zip` (or `-extension-vVERSION.zip` with `--release VERSION`) |
| `scripts/test-md-slice.mjs` | Fetches a URL / reads an HTML file, slices main content at balanced tag boundaries, runs each slice through the markdown converter, emits a structured report |
| `scripts/open-test-browser.sh` | Launches Playwright's Chromium with the extension + remote debugging on port 9222 + persistent profile, used by the live e2e suite (CDP-attach pattern; sidesteps Google's automation block) |
| `scripts/SeeWhatISee.py` | Dev-convenience symlink — `../skills/SeeWhatISee.py` (the canonical unified backend); used by e2e tests and ad-hoc CLI runs |

## Tests (`tests/`)

| File | Description |
|------|-------------|
| `tests/demo.html` | Demo page for screenshot-based interaction |
| `tests/manual/mouse-wheel-zoom-lab.html` | Manual page for tuning wheel / pinch zoom on real hardware — logs raw wheel events, runs candidate heuristics side by side |
| `tests/fixtures/extension.ts` | Playwright fixtures: persistent Chromium context (real temp download dir, so capture paths resolve), fixture HTTP server, `getServiceWorker()`, auto hooks |
| `tests/fixtures/capture-quota.ts` | Smart pre-test wait + auto-retry for `chrome.tabs.captureVisibleTab`'s 2/sec quota; replaces the unconditional 600ms sleep |
| `tests/fixtures/files.ts` | Test helpers for resolving downloads, sampling PNG pixels, verifying captures against `log.json`, and seeding / reading / resetting the capture log |
| `tests/fixtures/run-script.ts` | Test helpers for starting the skill scripts on any platform, and matching the paths they print |
| `tests/fixtures/pages/{purple,green,orange}.html` | Solid-color fixture pages used for pixel-verifiable screenshot tests |
| `tests/fixtures/pages/gradient.html` | Multi-stop linear-gradient page — used by the large-screenshot-recompress e2e to produce a capture where JPEG clearly beats PNG |
| `tests/fixtures/pages/shrink-target.html` | Grey page with a single centered black 50%×50% block — deterministic content for the Shrink e2e tests |
| `tests/fixtures/pages/shrink-nested.html` | Grey page → blue card → red inner block — exercises the two-step Shrink (page bg → card → inner block) e2e |
| `tests/fixtures/pages/red-image.html` | Fixture page with `<img>`s (http PNG, inline JPEG data URL, http JPEG, http WEBP) for the image-context capture e2e tests |
| `tests/fixtures/pages/red-pixel.png` | 200x200 solid-red PNG used as the `<img>` source in `red-image.html` |
| `tests/fixtures/pages/red-pixel.jpg` | 200x200 solid-red JPEG counterpart for tests that exercise the JPEG sticky bake-in path |
| `tests/fixtures/pages/red-pixel.webp` | 200x200 solid-red WEBP — used by tests that exercise the "non-PNG/JPG source bakes to PNG" branch |
| `tests/fixtures/pages/corrupt.png` | Text file named `.png` — passes the MIME-prefix check but fails image decode; used by the upload-spec decode-validation test |
| `tests/e2e/screenshot.spec.ts` | E2E tests for `captureVisible` (basic capture, delay, navigate-during-delay, tab-switch, deleted / wiped log recovery) |
| `tests/e2e/html-snapshot.spec.ts` | E2E test for `savePageContents` (HTML capture + log file verification) and the doctype / `saved from url=` headers on saved HTML |
| `tests/e2e/capture-with-details.spec.ts` | E2E for the Capture page flow core — save-option matrix (PNG/HTML/URL combos) and tab positioning/focus-return |
| `tests/e2e/capture-details-copy.spec.ts` | E2E for the Capture page's copy-filename buttons and per-tab download-cache semantics (including drawing-invalidates-cache) |
| `tests/e2e/capture-details-edit.spec.ts` | E2E for the edit-html / edit-selection dialogs, Preview toggle / sandboxed iframe, and scrape / screenshot failure UX |
| `tests/e2e/capture-paste.spec.ts` | E2E for rich-text paste — html→markdown / html-source routing, source-view short-circuit, real copy/paste round-trips |
| `tests/e2e/capture-prompt-autogrow.spec.ts` | E2E for the prompt textarea's auto-grow sizing — whole-row growth, box matches content, measuring never shifts layout width |
| `tests/e2e/capture-prompt-enter.spec.ts` | E2E for the Capture-page Prompt Enter behaviour and `defaultButton` setting — ring placement, plain/Shift/Ctrl/`\`+Enter routing, live updates |
| `tests/e2e/capture-details-download.spec.ts` | E2E for the per-row Save-as buttons + the in-dialog Download button (filenames, MIME, committed vs. uncommitted edits, cancel-doesn't-leak) |
| `tests/e2e/capture-drawing-helpers.ts` | Shared `__seeState` reads (kinds, crop, edit flags) plus the `dragEdge` / `previewPoint` / `expectRedAtRectEdge` utilities for the drawing specs |
| `tests/e2e/capture-drawing-basic.spec.ts` | E2E for per-tool draw → save flows (Box/Line/Arrow/Crop/Redact), the saved record's edit flags, Undo/Reset state + undo-of-Reset order |
| `tests/e2e/capture-drawing-resize-nudge.spec.ts` | E2E for box-edge resize, arrow-key nudge of an in-flight drag, and visible-pane clamping under zoom |
| `tests/e2e/capture-drawing-polyline.spec.ts` | E2E for Polyline / Poly-arrow chains and the Ctrl-promote shortcut, plus chain-lifetime edge cases |
| `tests/e2e/capture-drawing-convert.spec.ts` | E2E for the Convert action — shared target rule (incl. buried-box resize, Crop-tool divergence), the kind submenu, geometry-preserving conversion, Undo, keyboard reach |
| `tests/e2e/capture-drawing-snap.spec.ts` | E2E for snap-to behaviour — corners, edges, endpoints, axis-align, line projection, polyline loop close |
| `tests/e2e/capture-status-layout.spec.ts` | E2E for the page's vertical layout contract — a status message must not raise a scrollbar, and the rule stays centred |
| `tests/e2e/capture-watch-status.spec.ts` | E2E for the Capture page's watch indicator — planted session files (running and between runs), Stop writes the request, failure message, Pause flags the capture |
| `tests/e2e/capture-menu-keyboard.spec.ts` | E2E for keyboard use of the tool buttons (Space / Enter selects) and arrow navigation in the Zoom / More… / Ask menus |
| `tests/e2e/capture-undo-key.spec.ts` | E2E for `Ctrl+Z` / `Ctrl+Y` routing between the image edit stack and the prompt's own text undo, and the redo stack's semantics |
| `tests/e2e/capture-drawing-palette.spec.ts` | E2E for the palette Save / Copy buttons on the Capture page, with and without edits |
| `tests/e2e/capture-annotation-transfer.spec.ts` | E2E for annotation Copy / Paste / Import — cross-capture round-trip, re-derived applied crop, overwrite + per-edit Undo / Redo, disabled-state tooltips |
| `tests/e2e/capture-view-cropped.spec.ts` | E2E for the View cropped action — re-framing, crop-of-a-crop, edit re-mapping / off-frame drop, Undo / Redo, Reset and undoing it, More-menu dismissal + slide-up placement |
| `tests/e2e/capture-drawing-shrink.spec.ts` | E2E for the Shrink operator — target/label rules, history/Undo wiring, drill-through on nested fixtures |
| `tests/e2e/capture-zoom.spec.ts` | E2E for zoom sizing (1× = source-CSS-px parity via `naturalSize / DPR`), Fit cap, stroke-width + DPR-stub regressions, continuous wheel / pinch / key zoom with cursor anchoring, arrow-key fine pan, pan snap, Zoom-popover |
| `tests/e2e/capture-gesture-tab.spec.ts` | E2E that a capture targets the gesture's tab, not the last-focused window's, when the two disagree |
| `tests/e2e/toolbar-dispatch.spec.ts` | E2E for toolbar click routing — `handleActionClick`, with-selection dispatch, default-id migration, `copyLastSelectionFilename` |
| `tests/e2e/doctype-cases.ts` | Shared doctype variants (HTML5, none, legacy) for the HTML capture specs |
| `tests/e2e/details-helpers.ts` | Shared helpers for the Capture page flow specs — flow open, capture submit, editor read/write, clipboard + SW/page download spies |
| `tests/e2e/scrape-page-state.spec.ts` | Direct coverage for `scrapePageStateInPage` — real / no / CodeMirror-style fake / empty selections, `includeHtml` flag |
| `tests/e2e/more-captures.spec.ts` | E2E for the More-submenu shortcuts: `captureUrlOnly` (URL-only record) and `captureAll` (PNG + HTML + selection-if-any + record) |
| `tests/e2e/capture-image-context.spec.ts` | E2E for the image right-click flow — Save-screenshot bytes/path, Capture-page defaults, `imageUrl` persistence (incl. screenshot-unchecked), quiet-disabled HTML, JPEG format preservation (canvas fallback + MIME normalization) |
| `tests/e2e/capture-image-tab.spec.ts` | E2E for the image-tab routing — `captureVisible` / `captureAll` / `startCaptureWithDetails` on a bare image URL save source bytes, skip HTML, open the Capture page in upload-flow shape |
| `tests/e2e/copy-button-pressed.spec.ts` | E2E that Copy buttons hold `.pressed` for the async SW + writeText lifetime and clear it (incl. on error) |
| `tests/e2e/webp-png-cache-edit-sync.spec.ts` | E2E regression — WEBP source: repeat-Copy and same-revision multi-Capture keep `.png` ext aligned with on-disk bytes |
| `tests/e2e/large-screenshot-recompress.spec.ts` | E2E for capture-time PNG→JPEG recompress — JPEG wins on gradient, kept-PNG on solid color, threshold short-circuit |
| `tests/e2e/file-access-required.spec.ts` | E2E for the file-access requirement — the service-worker gate, and the dialog on the error and History pages |
| `tests/e2e/history-page.spec.ts` | E2E for the History page — rendering a seeded log, opening it, the Restore / Reopen / Delete row actions |
| `tests/e2e/log-history-files.spec.ts` | E2E for the flush to `history-*.json` and the History page reading the flushed file and `log.json` from disk |
| `tests/e2e/html-size-cap.spec.ts` | E2E for the HTML + selection size caps and compression — cap rejections, multi-MB round-trip, edit-save packing, corrupt-body degradation |
| `tests/e2e/upload-image.spec.ts` | E2E for the "Upload image to Capture..." entry — landing card, type/decode validation, menu-routing seam, PNG/JPG happy paths, JPG-stays-JPG sticky bake, WEBP→PNG conversion, multi-capture bump regression |
| `tests/e2e/image-size-pill.spec.ts` | E2E for the Capture-page Image-size pill (`#image-size-badge`) — text vs. saved dims/bytes, sticky / flipped format labels, live crop-drag dims, stability across a View-cropped swap |
| `tests/e2e/script-get-latest.spec.ts` | Tests for `SeeWhatISee.py --get-latest` (absolute paths, config file, error cases) |
| `tests/e2e/script-history.spec.ts` | Tests for `SeeWhatISee.py --all` / `--limit` over log.json + history files, the `--search` / `--filter_site` / `--filter_time` filters, `--list-unlinked-files`, and the `history.sh` wrappers |
| `tests/e2e/script-copy-to-dir.spec.ts` | Tests for `SeeWhatISee.py --get-latest --copy-to-dir` (file copy + path rewrite to target dir) |
| `tests/e2e/script-watch.spec.ts` | Tests for `SeeWhatISee.py --watch` (once/loop, `--after`, `--resume`, `--stop`, stop protocol, sessions across gaps, paused and deleted captures, config file, concurrency) |
| `tests/e2e/script-validation.spec.ts` | Tests for nonsense flag combinations (`--get-latest --after`, `--catch-up-one --loop`, unknown options) |
| `tests/e2e/script-combined.spec.ts` | Tests for combined-action ordering (`--stop` → `--get-latest` → `--watch`) and lenient log-missing semantics when `--get-latest` is combined with `--watch` |
| `tests/e2e/error-reporting.spec.ts` | E2E tests for `reportCaptureError` / `runWithErrorReporting` — spies on `chrome.tabs.create` to verify the Capture-failed page URL and friendly rewrites |
| `tests/e2e/options-refresh.spec.ts` | E2E tests for Options-page hotkeys — resyncing the toolbar tooltip when shortcut bindings change, and showing `Cmd+Enter` on a Mac |
| `tests/e2e/restore-last-capture.spec.ts` | E2E for "Restore last capture" — slot lifecycle, prompt restore, bump round-trip (reused filenames with no edits, `-N` suffix after edits), View-cropped image re-derived on restore then cleared by Reset |
| `tests/e2e/ask.spec.ts` | E2E tests for the Ask AI flow — menu rendering, exclude patterns, empty-payload + text-size guards, inject runtime, Alt+A keyboard binding |
| `tests/e2e/ask-pinned-tabs.spec.ts` | E2E tests for target-window pinning — pin lifecycle, dead/navigated/disabled-provider invalidation, plain-Ask reuse |
| `tests/e2e/ask-toolbar-pin.spec.ts` | E2E tests for the toolbar context-menu Set/Unset entry — eligibility, "Set"/"Unset" title flip, toggle behavior |
| `tests/e2e/ask-url-variants.spec.ts` | E2E tests for `urlVariants` — pre-send guard refuses unsupported kinds; Claude Code happy path (image + prompt) sends end-to-end |
| `tests/unit/ask-resolvers.test.mjs` | Unit tests for `resolveAcceptedKinds`, `resolveMaxAttachmentCount`, `resolveDestinationLabel`, `formatKindList` — pure helpers used by the URL-variant resolver |
| `tests/e2e/ask-helpers.ts` | Shared scaffolding for the Ask specs — fake-Claude state reader, provider-override seam, per-test hooks (snapshot/restore + pin reset), SW tab-URL observation wait |
| `tests/fixtures/pages/fake-claude.html` | Fake claude.ai composer (file input + ProseMirror-class contenteditable + Send button) used by the Ask specs so tests don't talk to the real claude.ai |
| `tests/e2e-live/lib/types.ts` | `LiveProvider` plugin contract for the live test suite — selectors plus per-provider DOM-verification helpers |
| `tests/e2e-live/lib/bridge.ts` | Shared postMessage-bridge driver (`callBridge`, `driveBridge`) that mirrors the widget's `callMain` so live specs exercise the same code path |
| `tests/e2e-live/lib/live-suite.ts` | Shared live-test cases parameterized by a `LiveProvider` — same suite runs against any provider |
| `tests/e2e-live/lib/popups.ts` | Composer wait / click helpers that fail quickly when a pop-up, login or setup page blocks a live test |
| `tests/e2e-live/lib/dom.ts` | Helpers that empty the composer for the live specs' `resetPage` hooks |
| `tests/e2e-live/claude.live.spec.ts` | Claude `LiveProvider` wiring (selectors imported from `claude.ts`, data-testid-based locators) — calls `runLiveSuite` |
| `tests/e2e-live/claude-code.live.spec.ts` | Claude Code `LiveProvider` wiring — reuses Claude's selectors / locators, declares `acceptedAttachmentKinds: ['image']`; the shared suite swaps in extra images for the text-payload tests |
| `tests/e2e-live/gemini.live.spec.ts` | Gemini `LiveProvider` wiring (selectors imported from `gemini.ts`, Quill + `uploader-file-preview` chips + Angular `user-query` locators) — calls `runLiveSuite`, plus the shared leftover-draft test |
| `tests/e2e-live/chatgpt.live.spec.ts` | ChatGPT `LiveProvider` wiring — calls `runLiveSuite`, plus the shared leftover-draft test |
| `tests/e2e-live/google.live.spec.ts` | Google live spec — custom (skips `runLiveSuite`); selectors smoke check, image-attaches-no-submit, image+prompt submit navigates to `/search?q=…` |

## Unit Tests (`tests/unit/`)

| File | Description |
|------|-------------|
| `tests/unit/markdown.test.mjs` | Pure unit tests for `src/markdown.ts` — run via `node --test` (no browser required) |
| `tests/unit/alt-keys.test.mjs` | Unit tests for `altShortcutKey` — Alt shortcuts on a Mac and elsewhere, keyboard layouts, text fields |
| `tests/unit/ask-glob.test.mjs` | Unit tests for the URL-glob matcher in `src/ask/index.ts` (`globMatch` / `matchesAny`) |
| `tests/unit/ask-inject-error.test.mjs` | Unit tests for `friendlyInjectError` in `src/ask/index.ts` (policy block error propagation) |
| `tests/unit/ask-settings.test.mjs` | Unit tests for the Ask provider settings normalizer + default-rotation helper |
| `tests/unit/url-helpers.test.mjs` | Unit tests for `src/url-helpers.ts` — first-segment extraction, 20-char truncation boundary, the bare-suffix fallback |
| `tests/unit/image-extension.test.mjs` | Unit tests for `imageExtensionFor` — MIME table, URL-pathname fallback, `.unknown` final fallback |
| `tests/unit/capture-directory.test.mjs` | Unit tests for capture-directory discovery — storage cache, download-history fallback — and the landing check on completed writes |
| `tests/unit/directory-listing.test.mjs` | Unit tests for `listCaptureDirectory` / `historyFilesAmong` — parsing Chrome's `file://` directory listing |
| `tests/unit/history-index.test.mjs` | Unit tests for the `history-files.json` index: entry validation, parsing, and `findHistoryFiles`' union with the listing or download records |
| `tests/unit/file-probe.test.mjs` | Unit tests for `captureFileExists` / `historyFilesFromDownloads` — what is on disk where the listing is denied |
| `tests/unit/log-reconcile.test.mjs` | Unit tests for reading `log.json` back, deleted-vs-unreadable via the directory listing, the unknown-directory first write, the verbatim append, and the failure messages |
| `tests/unit/log-record-prune.test.mjs` | Unit tests for erasing the `log.json` download records older than the write that just landed |
| `tests/unit/log-history-files.test.mjs` | Unit tests for the flush into `history-*.json` files — which records move, how the files are named, the index update, tombstones kept, and reading them back |
| `tests/unit/skill-wrappers.test.mjs` | Runs the skill wrappers through bash, and on Windows also from PowerShell |
| `tests/unit/tooltip.test.mjs` | Unit tests for `src/background/tooltip.ts` — `expandFragment`, `combineFragments`, `buildRow`, `saveDefaultsMenuTitle`, full `buildTooltip` |
| `tests/unit/menu-hint.test.mjs` | Unit tests for `src/background/menu-hint.ts` — `rowScope`, `buildRowGroup`, `buildMenuHint`, plus a sentinel-pin grep against `default-action.ts` |
| `tests/unit/shrink.test.mjs` | Unit tests for `src/shrink.ts` — solid bg / h-line / gradient / noise tolerance / wall collapse / clamp / patterned interior |
| `tests/unit/html-header.test.mjs` | Unit tests for `src/capture/html-header.ts` — comment placement, length prefix, `--` escaping, selection doctype |
| `tests/unit/packed-text.test.mjs` | Unit tests for `src/capture/packed-text.ts` — pack/skip thresholds, declining incompressible bodies, UTF-8 round-trip, size helpers |
| `tests/unit/session-quota.test.mjs` | Unit tests for `src/background/session-quota.ts` — `estimateRecordBytes`, `formatBytes`, `formatQuotaError`, `checkSessionStorageRoom` (with a `chrome.storage.session` stub) |
| `tests/unit/watch-status.test.mjs` | Unit tests for `src/capture/watch-status.ts` — status-file parsing, lease expiry, the stop request's contents |
| `tests/unit/error-reporting.test.mjs` | Unit tests for `friendlyErrorMessage` — covers each rewritten throw-site string plus the verbatim-passthrough fallback |
| `tests/unit/last-capture.test.mjs` | Unit tests for `src/background/last-capture.ts` — denylist contents, round-trip, `bases` regression, auto-carry of future fields, quota-swallow |
| `tests/unit/open-tab.test.mjs` | Unit tests for `src/background/open-tab.ts` — placement fields, popup/missing-window skips, unplaced retry, error propagation |

## Design Docs (`docs/`)

| File | Description |
|------|-------------|
| `file-index.md` | This file — one-line descriptions of every source file |
| `architecture.md` | High-level architecture: components, storage model, `log.json` shape, handoff to coding agents |
| `capture-actions.md` | Action catalog (`CAPTURE_ACTIONS`), default-click dispatch, toolbar / image / keyboard menus, adding a new capture mode |
| `capture-page.md` | Capture-page flow, image annotation, edit dialogs, copy-filename buttons, save and close, multi-capture filename strategy |
| `chrome-extension.md` | Chrome MV3 hazards: SW lifecycle, permissions rationale, error surface, context-menu gotchas, image-fetch strategies |
| `testing.md` | Playwright + devtools-console patterns for testing the extension |
| `smart-paste.md` | Rich-text paste on the Capture page — modes, `cleanCopiedHtml`, `shouldPasteAsText`, build wiring |
| `history-page.md` | History page — data source, columns, `file://` link degradations, search |
| `log-consistency.md` | Disk-authoritative capture log — reconcile states, learning the directory from the first write, how failures are reported |
| `options-and-settings.md` | Stored toolbar defaults + Capture-page Save defaults: storage shapes, dispatch, tooltip, Options page layout/wire |
| `ask-on-web.md` | "Ask AI" flow — Capture-page UI, provider registry, send flow, injected runtime, ProseMirror notes, diagnostics |
| `ask-widget.md` | In-page status / recovery widget — UI, theming, per-item orchestration, cross-world bridge, storage record, retry / cancel-and-replace |
| `ask-live-tests.md` | Manual live e2e suite — CDP-attach pattern, setup, design principles (token economy, library-only injection), troubleshooting, adding a provider |
| `antigravity-plugin.md` | Notes on the Google Antigravity plugin (manifest, install paths, pinned single-shot watch loop, release-repo mirror) |
| `codex-plugin.md` | Notes on the Codex plugin (packaging, `codex queue` watch loop, sandbox) |
| `claude-plugin.md` | Notes on the Claude Code plugin (marketplace/plugin manifests, install flow, `${CLAUDE_SKILL_DIR}` script references, local-dev shim) |
| `cli_commands.md` | Per-client command inventory, their backing wrapper scripts, and the unified `SeeWhatISee.py` backend |
| `watch-protocol.md` | The files, signals and session rules behind showing / stopping a watch script |
| `mcp-server.md` | Design doc for the `mcp-server/` MCP server — TS, single-bundled-file, mirrors `SeeWhatISee.py` plus a subscription stream |
| `images/copy-icon.png` | Inline icon image referenced from the README's Capture-page bullet for the Copy button |
| `images/edit-icon.png` | Inline icon image referenced from the README's Capture-page bullet for the Edit button |
| `images/download-icon.png` | Inline icon image referenced from the README's Capture-page bullet for the Save-as button |
