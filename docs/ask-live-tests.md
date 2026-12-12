# Ask AI live tests

Manual e2e tests that run our injection library
(`src/ask-inject.ts`) against the **real** AI provider pages
(claude.ai, gemini.google.com, chatgpt.com, google.com). Used to
confirm the production selectors still match the live DOM and the
production timing constants are still right.

These tests are **not** part of `pnpm test` — they require a
manually-launched browser, a logged-in test account, and they
create real conversations on that account. Run them when:

- You change selectors in `src/ask/<provider>.ts`.
- You change timings in `src/ask-inject.ts`.
- You suspect upstream DOM drift after an Ask failure in the wild.
- Before cutting a release.

## What's under test

Narrow scope by design — covered here:

- Each provider's selectors still resolve on the real page.
- The injection library at `src/ask-inject.ts` runs end-to-end
  against the real provider: file attaches, prompt typed,
  Send clicked.
- Production timing constants (`FILE_SETTLE_DELAY_MS = 1500`,
  `POLL_INTERVAL_MS = 150`, `SUBMIT_ENABLE_TIMEOUT_MS = 30_000`)
  are still enough headroom on a real network.

Explicitly **not** covered (the deterministic e2e suite handles
these):

- The Capture page UI / menu / message wiring.
- The matrix of Save-checkbox combinations.
- Edit-content / annotated-image flows.
- Error paths.

## Why CDP-attach instead of `launchPersistentContext`

- Google detects automation on page load when Playwright launches
  the browser itself, and refuses to let the user log in.
- Workaround: launch Chromium **manually** — Google can't tell
  it apart from a regular browser — then have Playwright attach
  afterward via `chromium.connectOverCDP`.
- Same pattern is used for Claude and ChatGPT for consistency,
  even though they don't currently block automation as
  aggressively.
- Cost: tests can't auto-launch the browser. You run a script
  once at the start of a session; the browser stays open across
  test runs.

## File layout

| File | Role |
|------|------|
| `playwright.config.live.ts` | Live config; one Playwright project per provider |
| `scripts/open-test-browser.sh` | Launches Playwright's Chromium with the extension + remote-debug port 9222 + persistent profile |
| `.chrome-test-profile/` | Persistent browser profile holding AI-provider login sessions (gitignored) |
| `tests/e2e-live/lib/types.ts` | `LiveProvider` plugin shape: selectors + DOM-verification helpers |
| `tests/e2e-live/lib/live-suite.ts` | Shared test cases — `runLiveSuite(provider)` runs the suite against any plugin |
| `tests/e2e-live/lib/popups.ts` | Waits for and clicks the composer, failing quickly when a pop-up or setup page blocks it |
| `tests/e2e-live/<provider>.live.spec.ts` | Thin per-provider wiring: builds a `LiveProvider`, calls `runLiveSuite` |

The deterministic e2e fixture at `tests/fixtures/extension.ts`
is **not** used by live tests. Each live spec attaches to the
running browser via `chromium.connectOverCDP` directly.

### Plugin pattern

Each provider's spec file is small — selectors, then a handful of
DOM-verification helpers, then `runLiveSuite(provider)`. The five
tests (selectors smoke, multi-file no-submit, two prompt-only
calls accumulate, two file-attach calls accumulate, image + HTML +
selection + prompt → submit) live once in `lib/live-suite.ts`.

When you add a new provider, you implement the plugin contract
(`LiveProvider`) and you get the same coverage Claude and Gemini
get, with no test logic copied.

## One-time setup

```bash
pnpm install
pnpm exec playwright install chromium
pnpm run build
scripts/open-test-browser.sh
```

A Chromium window opens.

- Log in to each AI provider's site (claude.ai,
  gemini.google.com, chatgpt.com). Use a **dedicated test account**
  for each — every auto-submit run creates a real conversation.
- Sessions persist in `.chrome-test-profile/`. Future runs reuse
  the saved login.
- Then use each site once by hand, so that one-time pop-ups don't block
  the tests:
  - Open it, attach an image, and send a short prompt such as "Reply OK".
    Some notices only appear at the first upload.
  - Dismiss or accept what comes up. Sites remember this per account.

Leave the browser running.

### When an agent runs the tests

- Ask before the first run in the user's browser. The tests bring its
  window to the front, and send prompts from the logged-in accounts.
- An agent can do the one-time step above and dismiss feature
  announcements. It should leave logins, age checks and terms to the
  user, unless the user has said to accept them.
- Run the ChatGPT upload tests as little as possible. See "ChatGPT stops
  accepting files" below.

## Running

```bash
pnpm run test:live-claude        # just Claude
pnpm run test:live-claude-code   # just Claude Code (claude.ai/code)
pnpm run test:live-gemini        # just Gemini
pnpm run test:live-chatgpt       # just ChatGPT
pnpm run test:live               # all enabled providers
```

The Claude Code project requires a test account whose plan includes
Claude Code. With any other account, its tests fail right away with a
message about it.

It also requires that the test browser's profile have already
selected a repo at least once on `claude.ai/code` — the Send button
stays disabled until that's done. A scratch repo is fine; once selected,
`claude.ai/code` redirects to the most recent `/code/session_<id>` on
each goto.

If the browser isn't running, you'll get a clear error pointing
at the launch script.

Production timings are exercised (no `__seeWhatISeeAskTuning`
override). Expect ~7 s per submitting test on Claude / ChatGPT
and ~5 s on Gemini.

## Test design principles

### Token economy: minimize submits

Each submit creates a real conversation in the test account and
consumes Claude server-side resources. Live specs follow the
**1-of-N submits** rule:

- One test per spec actually submits and verifies the
  user-message bubble appears in the conversation.
- That single submitting test exercises the full attachment
  matrix (image + HTML + selection together) so we don't need
  multiple submits to cover file-type variation.
- Every other test asserts on UI state without pressing Send:
  file thumbnails appear, composer is in the right state, etc.

### Inject the library, skip the extension

Live tests don't load the extension or drive the Capture page.
They:

1. Open a fresh provider tab.
2. `page.evaluate(<contents of dist/ask-inject.js>)` to install the
   IIFE's postMessage bridge listener on `window`.
3. Drive the bridge from `page.evaluate` — one `attachFile` op per
   attachment, then `typePrompt`, then `clickSubmit` (mirroring the
   widget's `runItems` flow in production).
4. Assert on the resulting DOM state.

This keeps the live suite fast and focused: the only thing that
can fail is the contract between our library and the real page —
exercised through the exact same bridge ops the widget uses.

### Test-account tagging

Each run uses a per-suite tag like `[SeeWhatISee live test claude
1777520000000]` (provider id + timestamp). Tagged messages cluster
at the top of the test account's history and are easy to identify
and delete by hand. Claude doesn't expose a programmatic
conversation-delete API.

### Tab reuse (don't raise the OS window)

CDP's `Target.createTarget` (what Playwright's `context.newPage()`
calls) activates the new tab and raises the OS window. The suite
goes to some lengths to keep that to a minimum:

- `getSharedProviderPage` first scans the open tabs for one whose
  URL **exactly matches the provider's start URL** (host + path).
  If found, it caches and reuses that tab. A tab on the provider's
  `blockedPage` is reused too.
- A tab on the same host but a different path (e.g. an active
  `claude.ai/chat/<id>` conversation you're reading) is skipped —
  we don't clobber in-flight work.
- Only when no eligible tab exists does the suite call `newPage`
  (one window raise).
- The browser handle and the per-provider tab references are held
  at module scope, so they're shared across the Claude / Gemini /
  ChatGPT suites in the same `pnpm run test:live`.
- `afterAll` navigates the cached page back to the start URL and
  leaves it open, so the *next* run finds it via the same loop.
- A worker-scoped auto fixture disconnects with `browser.close()`
  at worker teardown. This leaves the test browser and its tabs
  open.
  - Playwright creates a `/tmp/playwright-artifacts-*` dir (traces)
    for each `connectOverCDP` and deletes it when the connection
    closes. A worker that exits while still connected leaks the dir.
  - The disconnect can't go in `afterAll`. The runner records a
    trace chunk for each hook, and closing the connection inside
    the hook means that chunk never stops. Each unstopped chunk
    leaks a `/tmp/playwright-tracing-*` dir.

This avoids window raises across most providers.

**Gemini caveat**: the raise-prevention strategies above don't
help on gemini.google.com — the window still raises ~once per
test in a Gemini run. Claude / ChatGPT runs are quiet.

What we tried that didn't help:

- **Skipping `newPage`** by reusing the user's existing tab on
  `/app`. The tab is reused, but the `goto` between tests still
  raises.
- **Driving navigation from inside the page** with
  `window.location.replace(...)` instead of Playwright's
  `page.goto(...)` (which sends CDP `Page.navigate`). Same number
  of raises.
- **Same-URL `goto`** (URL stays at `/app` throughout a no-submit
  test). Inspecting `page.url()` between tests confirms the URL
  never drifts during the suite, so the raise isn't being caused
  by an actual cross-URL navigation. Each goto-as-reload still
  raises.

What that suggests:

- It's the page-load handler itself, not the navigation API.
- Something gemini.google.com runs on every fresh load (bundle
  init, auth refresh, service-worker activation, etc.) calls
  `window.focus()` or equivalent.
- Chrome obliges and raises the OS window.
- No goto-flavoured workaround is left.

Paths we did *not* take but that would in principle work:

- **Never navigate during the suite.** Reset composer text and
  attached files via DOM manipulation between tests instead of
  reloading the page. Adds a per-provider "clear state" helper to
  the `LiveProvider` plugin and makes the auto-submit test's
  reset trickier (post-submit URL has drifted). Worth it only if
  the per-test raise becomes a bigger nuisance than it currently
  is.
- **Run gemini.google.com with a profile flag** that disables its
  focus calls. There isn't an obvious one and we'd be debugging
  Google's bundle.

## Per-provider tests

Each provider runs the same set of tests, defined once in
`lib/live-suite.ts`:

| Test | Submits? | Asserts |
|------|----------|---------|
| Selectors smoke | No | The file-input entry selector and the prompt-composer selector match the live DOM. Type one character first so the Send button renders. |
| Multi-file no-submit | No | All three attachment types (image + HTML + selection) attach in one call; provider-specific locators see each by filename; composer is empty; user can keep typing. |
| Two prompt-only calls accumulate | No | Calling the runtime twice with text but no submit appends — pins the additive contract used by repeat-Ask flows. |
| Two file-attach calls accumulate | No | Calling the runtime twice with files but no submit shows both attachments — same contract on the upload side. |
| Multi-file + prompt → submit | **Yes** | Same payload + tagged prompt; provider-specific user-message locator sees the tag in the conversation. Then a follow-up call confirms the composer was reset and the runtime works against a fresh editor. |

### ChatGPT and Gemini only

The ChatGPT and Gemini specs also call `testLeftoverDraft`, which adds
the test **image-only Ask after a prior draft leaves the composer
clean**:

- It covers the `clearComposer` machinery described in
  [`ask-on-web.md`](ask-on-web.md#restored-draft-workaround).
- `clearComposer` doesn't run for the other providers.
- Gemini's test is skipped for accounts where Gemini doesn't restore
  drafts.

### Provider options

For destinations that accept only a subset of attachment kinds
(Claude Code is image-only via `LiveProvider.acceptedAttachmentKinds`),
the multi-file tests automatically swap text payloads for an extra
image so each test still exercises multi-file dispatch. The titles
shift accordingly (e.g. "image + html + selection attach, no submit"
becomes "two images attach, no submit").

Providers can also declare a per-turn attachment cap via
`LiveProvider.maxAttachmentCount` — typically mirrored from the
production `AskProvider`:

- ChatGPT sets this to 2; its composer rejects a third file.
- When the cap is below 3, the two multi-file cases drop their
  `selection.md` attachment and run as image + html, so the submit
  pipeline still exercises end-to-end on capped providers.
- Titles shift to reflect the actual payload (e.g. "image + html
  attach, no submit").
- Other providers leave the cap unset and exercise all three
  attachments.

A provider can also supply a `resetPage` hook that runs after the
goto + composer-ready wait, for destinations where the navigation
doesn't leave a clean composer:

- Claude Code's goto redirects to the last session, preserving
  queued prompts and attachment pills.
- claude.ai restores its draft — text and attachment thumbnails —
  after the navigation.
- ChatGPT restores unsent text, and so does Gemini for some accounts.

Each hook clears that state in place, so every test starts from a
known-clean composer.

If a site redirects accounts that can't use it, set
`LiveProvider.blockedPage` to recognize that page. The tests then fail
at once with its message. Claude Code uses this for its upgrade page.

### Claude-only

claude.ai persists the composer draft — text **and** attachment
thumbnails — across `goto(newTabUrl)`, so the shared suite's
navigate-between-tests reset isn't enough:

- `resetPage` clears the composer and clicks every
  `button[aria-label^="Remove"]`, one render at a time.
- Without it a second `test.png` from an earlier test makes the
  filename locators strict-mode ambiguous.
- Clear the composer with a `Range` scoped to it, never
  `execCommand('selectAll')` — the latter selects the whole
  document on claude.ai and takes ~10 s. `lib/dom.ts` holds the
  shared helper.

Attachment locators all hang off one wrapper:

- Every attachment mounts as `[data-testid="file-thumbnail"]`.
- Images are identified by an inner `img[alt="<filename>"]`, or in the
  newer layout by an inner `img` along with the filename as text.
- Files are identified by their text.

### Gemini-only

`openFreshProviderPage` calls `page.bringToFront()`. Gemini
defers rendering its upload menu indefinitely in a background tab,
and the shared tab is often *not* in front because the previous
suite left its own tab there.

Chips carry the filename only in their accessible description — a
hidden Angular CDK node referenced by `aria-describedby` — so the
spec matches them with XPath across that reference.

Don't chase a slow Gemini attach without checking machine load
first:

- Attaches take ~1.5 s on an idle machine.
- They stretch past 20 s when the full Playwright suite runs
  alongside them.
- Reading that as a Gemini problem has already put one round of
  timeout inflation into the production runtime.

### Google-only

`tests/e2e-live/google.live.spec.ts` doesn't use the shared suite
(see the header comment there for why), and detects a successful
attach differently:

- Google's `change` handler consumes the file and **resets the
  input**, so reading `input.files` after the bridge call always
  sees 0.
- The test registers a capture-phase `change` listener before
  calling the runtime and asserts on the filenames recorded there
  — that fires ahead of Google's handlers.
- It then waits for the attachment's "Remove" button, or its thumbnail
  in the newer layout, which Google renders once it has actually
  ingested the image. That guards against a dispatch that looked fine
  but was server-rejected.

## Troubleshooting

### "Failed to attach to CDP browser at http://127.0.0.1:9222"

You haven't launched the test browser, or it's been closed.

```bash
scripts/open-test-browser.sh
```

### "A pop-up on the … page is in the way"

The site is showing something like an age check, new terms or a
feature announcement. The message quotes its text.

- Deal with it in the test browser, then rerun. Most sites ask once
  per account.
- Pop-ups only fail a test that they block. The Ask code doesn't use
  the mouse, so some tests pass with a pop-up open.

### "The … prompt box didn't appear"

The message quotes the start of the page's text.

- If the page asks for a login or some setup, do that in the test
  browser and rerun.
- If the page looks normal, its DOM has probably changed. See the next
  section.

`tests/e2e-live/lib/popups.ts` has the checks and time limits for both.

### ChatGPT stops accepting files

Free accounts have an upload limit, and two or three runs of the ChatGPT
tests can reach it. Once it's reached, ChatGPT disables its file
inputs, and the upload tests fail with "The file-upload input is
disabled".

To check, open the "+" menu on chatgpt.com. It shows how long to wait,
which can be most of a day. The tests that don't upload still work.

### Selector smoke test fails

Most likely upstream DOM drift. Open the test browser yourself,
go to the provider's site, inspect the elements that match each
of the prod selectors, and update `src/ask/<provider>.ts`.

The live spec imports those selectors directly — there's no
separate mirror to keep in sync.

### Auto-submit test passes but no `user-message` bubble

Inspect the trace via `pnpm exec playwright show-trace
test-results/<…>/trace.zip`. Often the runtime returned `ok:
true` but Claude rejected the message (e.g., quota hit). Try
the same flow manually in the test browser to confirm.

### Iterating on extension code

Chrome doesn't auto-reload extensions when `dist/` files
change. After a `pnpm run build`:

- Either kill the test browser and rerun `scripts/open-test-browser.sh`.
- Or open `chrome://extensions` in the test browser, find the
  extension, click the reload icon (developer mode must be on).

The live tests don't depend on the extension being up-to-date —
they read `dist/ask-inject.js` directly — but if you're cross-
checking against the running extension, reload it first.

## Adding a new provider

1. Drop a spec at `tests/e2e-live/<provider>.live.spec.ts`:
   - Import `selectors` and `newTabUrl` from the prod adapter at
     `src/ask/<provider>.ts`.
   - Write the four DOM-verification helpers + `readComposerText`
     for that provider's chip / message DOM.
   - Call `runLiveSuite(provider)`.
   - `gemini.live.spec.ts` is the smallest template.
   - For non-chat destinations whose composer doesn't survive a
     submit (Google Search navigates to `/search?q=...`),
     `runLiveSuite` doesn't fit — write a custom spec with a few
     focused tests. `google.live.spec.ts` is the template.
2. Add a matching project entry in `playwright.config.live.ts`
   (follow the Claude / Gemini / ChatGPT / Google pattern).
3. Log in to the provider in the running test browser
   (`.chrome-test-profile/` retains the session).
4. Optionally add a `pnpm run test:live-<provider>` script.

## Cleanup

Each "auto-submit" run creates a real conversation in the test
account, tagged `[SeeWhatISee live test <timestamp>]`. They sort
to the top of the conversations list. Delete by hand when they
accumulate. No programmatic API to do this.
