# Testing

How the SeeWhatISee test suite is wired and the patterns to use
when adding new tests.

For Ask-flow live tests against real provider sites see
[`ask-live-tests.md`](ask-live-tests.md). For shrink-algorithm
unit tests, see `src/shrink.ts` and the e2e specs that pin the
multi-step drilling behavior.

## Testing an MV3 extension with Playwright

### Persistent context with the unpacked extension loaded

- The worker-scoped fixture in `tests/fixtures/extension.ts`
  launches a Chromium persistent context with
  `--load-extension=<dist>` plus an allowlist for the extension
  service worker.
- Run `pnpm run build` first so `dist/` is up to date.

### `getServiceWorker()` re-resolves every call

- MV3 service workers idle out quickly, and a previously
  obtained handle can go stale between test steps.
- The helper re-resolves on each call with a no-op probe.
- There's still a tiny TOCTOU window (the SW can die between
  probe and caller's `evaluate`); practical mitigation is to
  bundle all work for a single test into one `evaluate` block.

### Parallelism is per file, across whole browsers

- `fullyParallel: false` keeps each spec file on a single worker;
  `workers` is unset, so Playwright uses half the cores.
- Every worker gets its own browser, profile, download dir,
  `captureVisibleTab` quota, and fixture HTTP server — nothing is
  shared, which is what makes this safe.
- A worker is a whole Chromium, so this is real CPU load, but the
  tests mostly wait on CDP and SW round-trips: 4 workers cut the
  suite from 8.8 min to ~3 min on an 8-core box.
- Don't push it higher by hand. At 6 workers the gain was ~30 s and
  contention started tripping the 5 s `expect` timeouts.

### The test tree is type-checked separately

- `tsconfig.json` compiles `src/` only, and Playwright transpiles
  specs without checking types — so nothing checked `tests/*.ts`.
- `tsconfig.tests.json` + `pnpm run typecheck:tests` close that gap,
  and `pnpm test` runs the check before the suite.
- It runs in about a second, so it's the cheapest way to catch a
  broken annotation before paying for a 9-minute e2e run.

### Shared per-test hooks must be fixtures, not `beforeEach`

- `tests/fixtures/extension.ts` is imported by every e2e spec, but
  Node caches the module: its top level executes **once per
  Playwright worker**, while the worker's *first* spec file loads.
- Playwright attaches a `test.beforeEach` / `test.afterEach` to
  whichever file is loading when the call runs. Module-level hooks
  there therefore covered only that first spec file — every later
  file in the worker ran without them, silently.
- That is exactly what happened here: the capture-quota wait and
  the leftover-page cleanup stopped running after the first spec
  file, so pages leaked for the rest of the worker's life.
- Each extra attached page slows every CDP round-trip, which made
  identical tests run several times slower purely because of what
  ran before them.
- **Rule:** shared per-test setup/teardown belongs in an
  `{ auto: true }` fixture (`extensionHooks`), which has no file
  affinity. Reserve `beforeEach`/`afterEach` for hooks written
  inside a spec file, or in a helper the spec calls at load time
  (e.g. `installAskTestHooks()`).
- Corollary, now that cleanup really does run everywhere: a page
  must not be expected to survive into a later test. Create pages
  inside the test that uses them.

### Playwright cannot click the toolbar or open a context menu

- There's no real click on the extension icon and no
  `contextMenu.show()`-style API.
- We attach every capture function to `self.SeeWhatISee` in
  `background.ts` and drive tests via
  `serviceWorker.evaluate(() => self.SeeWhatISee.captureVisible())`.
- Any new feature that adds a user-triggered code path should
  register itself on `self.SeeWhatISee` so tests can reach it.

### Page `download` event never fires for SW-initiated downloads

- Playwright's context-level `download` event only fires for
  downloads a page initiates (an attachment-style navigation).
- `chrome.downloads.download` from the service worker is
  invisible to that event.
- We resolve downloads via `chrome.downloads.search({ id })`
  inside the SW, polling for `state === 'complete'`, then
  reading the returned `filename` field — the real on-disk path.
  `tests/fixtures/extension.ts` turns off Playwright's download
  interception and points Chrome at a per-worker temp directory, so
  files land under the names the extension asked for (see
  `log-consistency.md` → Testing).

### Capturing the SW-opened error tab

- `runWithErrorReporting` opens an error-page tab on failure. The
  error-reporting e2e spec asserts on the `?error=` query param of
  that tab's URL.
- We **spy on `chrome.tabs.create`** rather than listening for
  `chrome.tabs.onCreated`. The extension only has the `activeTab`
  permission (no `tabs` permission), so Chrome strips URL fields
  from tabs delivered to `onCreated`/`onUpdated` listeners — a
  filter on `capture.html?error=` would never match.
- Spy + action + read all happen inside a **single**
  `serviceWorker.evaluate` block. The MV3 service worker can
  recycle between separate `evaluate` calls and drop the spy
  state, stranding the read.
- Same `chrome.tabs.create` stub shape as `upload-image.spec.ts` —
  capture create-properties without actually opening a tab so the
  suite doesn't accumulate stray windows.

### `chrome.tabs.captureVisibleTab` rate limit

- Capped at `MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND`
  (~2 calls/sec per window) — a third call within any rolling
  1-second window throws.
- Handled by `tests/fixtures/capture-quota.ts`:
  - `installCaptureQuotaTracker(sw)` patches the SW-side
    `chrome.tabs.captureVisibleTab` to record the last 2 successful
    call timestamps in `globalThis.__seeCapTimes`, and to
    auto-retry on the quota error using the exact remaining wait
    computed from the ring.
  - `waitForCaptureQuota(sw)` reads the ring and sleeps only the
    minimum needed (often 0 ms) so a third call won't trip the
    quota.
- The `extensionHooks` auto fixture in
  `tests/fixtures/extension.ts` installs the tracker and waits —
  specs no longer carry their own ~600 ms cushion.
- Backoff retries are tagged `[capture-quota]` and forwarded from
  the SW console to test stderr, so spikes in retries are visible
  during a run without per-spec instrumentation.

### Pointer coordinates are truncated to whole CSS pixels

Chrome truncates the coordinates the DevTools protocol hands it, so
`page.mouse.move(x, 351.6)` arrives in the page as `clientY === 351`.

- The Capture page's preview image is centred in a flex row, so its
  viewport origin is routinely fractional (e.g. `y = 301.59375`).
- A spec that builds a target as `r.y + 100`, dispatches it, then
  asserts against its own unrounded `r.y + 100` is comparing 401.59
  against the 401 the page actually saw.
- **This fails silently for a long time.** While the origin's fraction
  is under 0.5 the miss is inside the usual `toBeCloseTo(…, 0)`
  tolerance; the day an unrelated layout change pushes the fraction
  over 0.5, a pile of drawing specs goes red at once with no change to
  the code under test. That is what happened once already.
- Use `previewPoint(r, dx, dy)` from `capture-drawing-helpers.ts` for
  every dispatched point, and assert against what it returns:
  - `x` / `y` — the floored viewport coords, matching what the page
    will see.
  - `dx` / `dy` — the offset from the image origin the page will
    *actually* see, for percent-space assertions. Not the requested
    offset.
- Points read *back* from the page (a committed box corner, a line
  endpoint that a drag is meant to snap onto) keep their exact
  fractional values — don't round those, or the snap assertions stop
  meaning anything.

## GitHub Actions

`.github/workflows/test.yml` runs the same steps as `pnpm test` on
Linux, macOS and Windows.

- Pushes to `main` and pull requests run it on all three platforms.
- To start a run by hand, use the repo's *Actions* tab or
  `gh workflow run test.yml`. It can run just part of the tests (see
  below).
- The run's page lists the tests that failed or needed a retry.
- The run's `test-results-<os>` artifact has a trace of each retry, which
  shows the pages step by step. Open one with
  `pnpm exec playwright show-trace <file>`.
- The steps after the install all run even if an earlier one fails, so
  one run shows everything broken on a platform.
- `tests/unit/skill-wrappers.test.mjs` runs the skill wrappers the way
  an agent does on each platform: bash (3.2 on macOS, Git Bash on
  Windows), and on Windows also PowerShell starting Git Bash.
- The `script-*.spec.ts` tests start scripts with `scriptCommand` from
  `tests/fixtures/run-script.ts`, since Windows can't run a `.py` or
  `.sh` file directly. Tests that need Unix signals or file permissions
  are skipped there.

### Running part of the tests

To debug a failure on one platform, pick what to run there. A run that
uses `tests`, `grep`, `repeat` or `command` skips the checks and the rest
of the suites.

```sh
# One platform, or one suite (unit, mcp-server or e2e).
gh workflow run test.yml -f os=windows-latest -f suite=unit

# Some files or directories, of any suite. Add a line number for one test.
gh workflow run test.yml -f os=macos-latest -f tests='tests/e2e/ask.spec.ts tests/e2e/capture-zoom.spec.ts:<line>'

# Every test in a suite whose name matches a regular expression.
gh workflow run test.yml -f os=macos-latest -f suite=e2e -f grep='undo|redo'

# A flaky test, 20 times.
gh workflow run test.yml -f os=macos-latest -f tests=tests/e2e/history-page.spec.ts -f grep='Reopen keeps' -f repeat=20

# Any bash command, after the build.
gh workflow run test.yml -f os=windows-latest -f command='python3 --version; ls dist'
```

- `tests` replaces `suite`. `grep` and `repeat` work with either one.
  `command` replaces them all, and stops at the first part that fails.
- A line number has to be the one the test's `test(` is on. Node can't
  pick a unit or MCP server test by line, so use `grep` for that.
- For browser and script tests, `grep` also matches file paths and the
  names of `test.describe` groups.
- The run fails if a file or the `grep` picks no test.
- A run's log is public, with its `command` and the output. Don't put a
  password or token in one.
- Runs with `tests`, `grep` or `repeat` don't retry failed tests, so
  `repeat` shows how often one fails. They save no traces.
- `scripts/ci-selected-tests.mjs` runs the picked tests. It reads the
  choices from environment variables, so it also works locally after a
  build:
  `TESTS=tests/e2e/capture-zoom.spec.ts REPEAT=3 node scripts/ci-selected-tests.mjs`.

### Trying a fix on a branch

GitHub runs only what has been pushed. With `--ref`, it takes the code
and the workflow file from that branch, so a fix for another platform can
be tried there before it goes to `main`:

```sh
git push -u origin fix-mac-tests
gh workflow run test.yml --ref fix-mac-tests -f os=macos-latest -f tests=tests/e2e/capture-zoom.spec.ts
gh run list --workflow test.yml --branch fix-mac-tests   # shows the run's ID
gh run watch <id> --exit-status
gh run view <id> --log-failed
```

Pushing a branch starts no run by itself. Opening a pull request for it
starts a full one.

### Failures that show up only on the Mac runner

- Playwright uses half the cores, which is a single worker there. Every
  spec file then shares one browser and one capture folder, so a file that
  one test leaves behind can break a later one.
- Add `--workers=1` to reproduce that locally.

## Practical devtools-console workflow

- **Open the SW console** via `chrome://extensions` → Service
  worker link on the SeeWhatISee card.
- **A no-arg `SeeWhatISee.captureVisible()` usually fails** with
  `No active tab found to capture` because DevTools itself is
  the focused window. `SeeWhatISee.captureVisible(2000)` is the
  working pattern: start the delayed capture, click into the
  real window, wait for the capture. Any `delayMs` is fine —
  pick a longer one if 2s doesn't give you enough time to
  switch windows.
- The SW devtools console is also the fastest way to exercise:
  - `savePageContents()` — grab the current tab's HTML.
  - `reportCaptureError(new Error("…"))` — test the error
    surface without having to trigger a real failure (opens a
    `capture.html?error=…` tab next to the active tab).
