// Shared live-test harness: runs the same set of tests against any
// provider that supplies a `LiveProvider` plugin. Per-provider specs
// (`tests/e2e-live/<provider>.live.spec.ts`) just import this and
// call `runLiveSuite(<provider>)`.
//
// Scope intentionally matches the design doc (`docs/ask-live-tests.md`):
//   - One test per spec actually submits ("1-of-N submits" rule).
//   - All other tests assert on UI state without pressing Send.
//   - Every test uses `chromium.connectOverCDP` against the manually-
//     launched test browser, never launches its own.

import fs from 'node:fs';
import path from 'node:path';
import {
  test as base,
  expect,
  chromium,
  type Browser,
  type Page,
} from '@playwright/test';
import type { LiveProvider } from './types.js';
import { driveBridge, type AskAttachment } from './bridge.js';
import { clickComposer, waitForComposer } from './popups.js';

const CDP_ENDPOINT = process.env.SEE_LIVE_CDP_ENDPOINT ?? 'http://127.0.0.1:9222';
const REPO_ROOT = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  '../../..',
);
const ASK_INJECT_PATH = path.join(REPO_ROOT, 'dist/ask-inject.js');

// ─── Module-level state, shared across every `runLiveSuite` call ───
//
// Why module-level (not per-suite): we run with `workers: 1`, so all
// three provider suites execute in the same worker process. Holding
// the CDP browser handle and the per-provider tabs at module scope
// means we connect once and we touch each provider's tab once,
// regardless of how many suites and tests run.
//
// Why we don't close anything between runs: CDP's `Target.createTarget`
// (the only call here that raises the OS window) fires on
// `ctx.newPage()`. If we close-and-reopen between runs, every run
// pays N raises. By leaving the tabs open and navigating them back
// to the provider's start URL in afterAll, the *next* run finds the
// tabs sitting on the start URL and reuses them — zero raises.

let SHARED_BROWSER: Browser | null = null;
const SHARED_PAGES = new Map<string, Page>();
/** Tabs this worker opened, as opposed to ones it found open. */
const OPENED_PAGES = new Set<Page>();

// Playwright makes a `/tmp/playwright-artifacts-*` dir (traces) for
// each `connectOverCDP` and deletes it when the connection closes, so
// a worker that exits while still connected leaks it. The worker
// fixture below drops the connection at worker teardown, which leaves
// the test browser and its tabs open.
//
// It must not run in an `afterAll`. The test runner records a trace
// chunk for each hook and stops the chunk when the hook ends. Closing
// the connection inside the hook removes the context first, so the
// runner never stops that chunk, and each unstopped chunk leaks a
// `/tmp/playwright-tracing-*` dir. Worker fixture teardown runs after
// the runner has stopped all chunks.
const test = base.extend<object, { disconnectSharedBrowser: void }>({
  disconnectSharedBrowser: [
    async ({}, use) => {
      await use();
      const browser = SHARED_BROWSER;
      SHARED_BROWSER = null;
      SHARED_PAGES.clear();
      OPENED_PAGES.clear();
      await browser?.close().catch(() => {});
    },
    { scope: 'worker', auto: true },
  ],
});

export async function getSharedBrowser(providerLabel: string): Promise<Browser> {
  if (SHARED_BROWSER && SHARED_BROWSER.isConnected()) return SHARED_BROWSER;
  // Old handle (if any) is dead — its `Page` references are bound to
  // the disconnected browser and can't be reused. Drop them so the
  // next call to `getSharedProviderPage` re-scans `ctx.pages()`
  // against the freshly-attached handle.
  SHARED_PAGES.clear();
  try {
    SHARED_BROWSER = await chromium.connectOverCDP(CDP_ENDPOINT, { timeout: 15_000 });
    return SHARED_BROWSER;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Could not attach to test browser at ${CDP_ENDPOINT}: ${msg}\n\n` +
        `Launch it first:\n` +
        `  scripts/open-test-browser.sh\n` +
        `then log in to your ${providerLabel} test account and rerun.`,
    );
  }
}

export async function getSharedProviderPage(
  browser: Browser,
  provider: LiveProvider,
): Promise<Page> {
  const cached = SHARED_PAGES.get(provider.id);
  if (cached && !cached.isClosed()) return cached;

  const ctx = browser.contexts()[0];
  if (!ctx)
    throw new Error('CDP browser has no contexts — is it fully started?');

  // Try to reuse an existing tab sitting on the provider's start URL
  // exactly. The pathname check matters: we want `claude.ai/new`,
  // not the user's `claude.ai/chat/<id>` active conversation. After
  // any previous run's afterAll we've navigated our tab back to the
  // start URL, so this branch keeps hitting after the very first run.
  const startUrl = new URL(provider.newTabUrl);
  for (const p of ctx.pages()) {
    if (p.isClosed()) continue;
    let parsed: URL;
    try {
      parsed = new URL(p.url());
    } catch {
      continue;
    }
    // A tab left on the provider's blocked page is reused too.
    // Otherwise each failed test would open another one, since
    // Playwright starts a new worker after a failure.
    if (
      (parsed.host === startUrl.host &&
        parsed.pathname === startUrl.pathname) ||
      provider.blockedPage?.matches(parsed)
    ) {
      SHARED_PAGES.set(provider.id, p);
      return p;
    }
  }

  // No eligible tab — pay one window raise. Subsequent runs find this
  // newly-opened tab via the loop above and skip the raise.
  const page = await ctx.newPage();
  SHARED_PAGES.set(provider.id, page);
  OPENED_PAGES.add(page);
  return page;
}

// 1×1 transparent PNG — smallest possible image attachment, keeps
// network traffic and account usage minimal.
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFhAJ/wlseKgAAAABJRU5ErkJggg==';

/** Whether the provider's composer accepts the given kind at
 *  `newTabUrl`. `undefined` means no restriction, which the shared
 *  suite reads as "accept everything." */
function accepts(provider: LiveProvider, kind: 'image' | 'text'): boolean {
  const allowed = provider.acceptedAttachmentKinds;
  if (!allowed || allowed.length === 0) return true;
  return allowed.includes(kind);
}

/**
 * Run the shared live-test suite (selectors smoke, multi-file
 * no-submit, two prompt-only calls accumulate, two file-attach
 * calls accumulate, image+html+selection+prompt → submit) against
 * any AI provider that supplies a `LiveProvider` plugin. Per-
 * provider specs in `tests/e2e-live/<provider>.live.spec.ts` are
 * thin wrappers around a single `runLiveSuite(provider)` call.
 */
export function runLiveSuite(provider: LiveProvider): void {
  const composer = provider.composerSelector ?? provider.selectors.textInput[0];
  let askInjectSrc: string;
  // Per-run tag so each Ask test's user-message bubble is unique
  // (and conversations sort to the top of your account's history,
  // easy to find and delete by hand). Provider-tagged so logs from
  // a multi-provider run are separable.
  const RUN_TAG = `[SeeWhatISee live test ${provider.id} ${Date.now()}]`;

  test.beforeAll(async () => {
    if (!fs.existsSync(ASK_INJECT_PATH)) {
      throw new Error(
        `Build the extension first — ${ASK_INJECT_PATH} not found.\n` +
          `Run: pnpm run build`,
      );
    }
    askInjectSrc = fs.readFileSync(ASK_INJECT_PATH, 'utf8');
    // Warm the shared browser handle. No-op after the first suite
    // (Claude/Gemini/ChatGPT all share the connection).
    await getSharedBrowser(provider.label);
  });

  test.afterAll(async () => {
    // Navigate the cached page back to the provider's start URL so
    // that the *next* run (which gets a fresh `SHARED_PAGES` map)
    // finds it via the start-URL loop in `getSharedProviderPage` and
    // skips `newPage`. We never close the page: closing it defeats
    // the cache (next run pays N raises again). The browser handle
    // stays connected until worker teardown (see the
    // `disconnectSharedBrowser` fixture).
    const page = SHARED_PAGES.get(provider.id);
    if (page && !page.isClosed()) {
      try {
        await page.goto(provider.newTabUrl, {
          waitUntil: 'domcontentloaded',
        });
        // If the site redirected to a login page, say, the next worker
        // won't recognize this tab and will open another one.
        const end = new URL(page.url());
        const start = new URL(provider.newTabUrl);
        const reusable =
          (end.host === start.host && end.pathname === start.pathname) ||
          provider.blockedPage?.matches(end);
        if (!reusable && OPENED_PAGES.has(page) && page.context().pages().length > 1) {
          await page.close();
        }
      } catch {
        // Tab may have been closed by the user or the auto-submit
        // flow may have left it in an awkward state; ignore.
      }
    }
  });

  async function openFreshProviderPage(): Promise<Page> {
    const browser = await getSharedBrowser(provider.label);
    const page = await getSharedProviderPage(browser, provider);
    // Make the tab the active one. Not cosmetic: providers defer
    // work in hidden tabs (Gemini's upload menu never finishes
    // populating in the background), and the shared tab is often
    // *not* the foreground one because the previous suite left its
    // own tab in front.
    await page.bringToFront();
    // Reset page state via `goto` — clears the composer, drops any
    // attached files, and unloads the runtime IIFE. Skipping this
    // would leak state across the suite.
    await page.goto(provider.newTabUrl, { waitUntil: 'domcontentloaded' });
    await waitForComposer(page, provider);
    // Optional provider-specific extra cleanup, for destinations
    // where `goto(newTabUrl)` doesn't actually reset the composer.
    // See the specs that define it for what each site preserves
    // across the navigation.
    if (provider.resetPage) await provider.resetPage(page);
    return page;
  }

  async function loadAskRuntime(page: Page): Promise<void> {
    // Shrink the runtime's preview-confirm window via the test-only
    // tuning hook so a silent destination-side reject (e.g. ChatGPT
    // rate-limiting a particular file kind) fails the live test in
    // ~3 s instead of the production 8 s. Production never sets the
    // global; this affects only the live suite's iteration speed. See
    // `tuning()` in `src/ask-inject.ts` for the supported keys.
    await page.evaluate(() => {
      (window as unknown as {
        __seeWhatISeeAskTuning?: { previewConfirmTimeoutMs?: number };
      }).__seeWhatISeeAskTuning = { previewConfirmTimeoutMs: 3000 };
    });
    // The compiled bundle is a self-contained IIFE — evaluate runs it
    // and the IIFE installs the postMessage bridge listener (same one
    // the widget drives in production). No exports, no module wrapper
    // to unpack.
    await page.evaluate(askInjectSrc);
  }

  function callAskRuntime(
    page: Page,
    attachments: AskAttachment[],
    promptText: string,
    autoSubmit: boolean,
  ): Promise<{ ok: boolean; error?: string }> {
    return driveBridge(
      page,
      provider.selectors,
      attachments,
      promptText,
      autoSubmit,
    );
  }

  // ─── Selector smoke test ───────────────────────────────────────

  test(`${provider.label}: selectors match the real DOM`, async () => {
    const page = await openFreshProviderPage();
    // For providers that surface their file input only after a click
    // chain (Gemini), check the FIRST preFileInputClicks selector
    // — that's the runtime's actual entry point. Otherwise walk the
    // ranked fileInput list and require *some* selector to match,
    // mirroring how the runtime itself searches: providers that
    // share the Claude adapter (Claude + Claude Code) carry
    // selectors that are most-specific for one and irrelevant for
    // the other, so a strict `[0]` check would fail half the time.
    const preClicks = provider.selectors.preFileInputClicks ?? [];
    if (preClicks.length > 0) {
      await expect(page.locator(preClicks[0])).toBeAttached({
        timeout: 5_000,
      });
    } else {
      let fileFound = false;
      for (const sel of provider.selectors.fileInput) {
        if ((await page.locator(sel).count()) > 0) {
          fileFound = true;
          break;
        }
      }
      expect(fileFound, 'no file-input selector matched').toBe(true);
    }
    await expect(page.locator(composer)).toBeVisible();

    // Some providers (e.g. Claude) only render the Send button into
    // the DOM once the composer has something to send. Type a
    // character so the button appears, then assert our selector
    // matches it.
    await clickComposer(page, provider.label, composer);
    await page.keyboard.type('x');
    // Walk the ranked list and require *some* selector to match —
    // most specific often shifts a release at a time. Poll rather
    // than checking once: claude.ai debounces the empty → non-empty
    // composer transition and takes ~2 s to swap the mic button for
    // Send.
    await expect
      .poll(
        async () => {
          for (const sel of provider.selectors.submitButton) {
            if ((await page.locator(sel).count()) > 0) return true;
          }
          return false;
        },
        { timeout: 10_000, message: 'no submit-button selector matched' },
      )
      .toBe(true);
  });

  // ─── No-submit multi-file attach ───────────────────────────────

  // For text-rejecting providers we drop the text attachments and run
  // as "two images attach, no submit" — multi-file dispatch is the
  // test's primary purpose. For text-accepting providers the default
  // payload is image + html + selection (3 files), but when the
  // provider caps attachments below 3 we drop `selection.md` so the
  // case still runs end-to-end (ChatGPT: max 2 → image + html). Title
  // shifts to reflect the actual payload.
  const wantsSelectionAttachment =
    accepts(provider, 'text')
      && (provider.maxAttachmentCount === undefined
        || provider.maxAttachmentCount >= 3);
  const noSubmitTitle = accepts(provider, 'text')
    ? wantsSelectionAttachment
      ? `${provider.label}: image + html + selection attach, no submit`
      : `${provider.label}: image + html attach, no submit`
    : `${provider.label}: two images attach, no submit`;
  test(noSubmitTitle, async () => {
    const page = await openFreshProviderPage();
    await loadAskRuntime(page);
    const attachments: AskAttachment[] = [
      {
        data: TINY_PNG_DATA_URL,
        kind: 'image',
        mimeType: 'image/png',
        filename: 'test.png',
      },
    ];
    if (accepts(provider, 'text')) {
      attachments.push({
        data: '<html><body><p>fixture html for live test</p></body></html>',
        kind: 'text',
        mimeType: 'text/html',
        filename: 'contents.html',
      });
      if (wantsSelectionAttachment) {
        attachments.push({
          data: '## live test selection\n\nhello world',
          kind: 'text',
          mimeType: 'text/markdown',
          filename: 'selection.md',
        });
      }
    } else {
      attachments.push({
        data: TINY_PNG_DATA_URL,
        kind: 'image',
        mimeType: 'image/png',
        filename: 'extra.png',
      });
    }
    const result = await callAskRuntime(page, attachments, '', false);
    expect(result.ok, result.error).toBe(true);

    // 1) Image preview attached.
    await expect(provider.imageAttachmentLocator(page, 'test.png')).toBeVisible({
      timeout: 10_000,
    });
    // 2) The other attachments. Branch shape mirrors the payload
    //    branch above so each provider only asserts on what it
    //    actually got.
    if (accepts(provider, 'text')) {
      await expect(
        provider.fileAttachmentLocator!(page, 'contents.html'),
      ).toBeVisible({ timeout: 10_000 });
      if (wantsSelectionAttachment) {
        await expect(
          provider.fileAttachmentLocator!(page, 'selection.md'),
        ).toBeVisible({ timeout: 10_000 });
      }
    } else {
      await expect(
        provider.imageAttachmentLocator(page, 'extra.png'),
      ).toBeVisible({ timeout: 10_000 });
    }

    // 3) Composer was NOT submitted.
    await expect(provider.userMessageLocator(page, RUN_TAG)).toHaveCount(0);

    // 4) Composer is empty and the user can keep typing on top.
    const text = await provider.readComposerText(page);
    expect(text.trim()).toBe('');
    await clickComposer(page, provider.label, composer);
    await page.keyboard.type(`${RUN_TAG} (manual continuation)`, { delay: 5 });
    await expect(page.locator(composer)).toContainText(
      RUN_TAG,
    );
  });

  // ─── Two-step accumulation tests ───────────────────────────────
  //
  // The injection runtime is intentionally additive: it doesn't
  // clear the composer first. Calling it twice without submit
  // between matches what happens when a user runs Ask twice from
  // the extension before pressing Send.

  test(`${provider.label}: two prompt-only calls accumulate text`, async () => {
    const page = await openFreshProviderPage();
    await loadAskRuntime(page);

    const r1 = await callAskRuntime(page, [], `${RUN_TAG} part one. `, false);
    expect(r1.ok, r1.error).toBe(true);

    const r2 = await callAskRuntime(page, [], `${RUN_TAG} part two.`, false);
    expect(r2.ok, r2.error).toBe(true);

    // Both segments present, in order. Substring + index check is
    // resilient to editor paragraph rendering details.
    const text = await provider.readComposerText(page);
    const i1 = text.indexOf('part one.');
    const i2 = text.indexOf('part two.');
    expect(i1).toBeGreaterThanOrEqual(0);
    expect(i2).toBeGreaterThanOrEqual(0);
    expect(i1).toBeLessThan(i2);

    await expect(provider.userMessageLocator(page, RUN_TAG)).toHaveCount(0);
  });

  test(`${provider.label}: two file-attach calls accumulate attachments`, async () => {
    const page = await openFreshProviderPage();
    await loadAskRuntime(page);

    const r1 = await callAskRuntime(
      page,
      [
        {
          data: TINY_PNG_DATA_URL,
          kind: 'image',
          mimeType: 'image/png',
          filename: 'first.png',
        },
      ],
      '',
      false,
    );
    expect(r1.ok, r1.error).toBe(true);
    await expect(provider.imageAttachmentLocator(page, 'first.png')).toBeVisible({
      timeout: 10_000,
    });

    // Second call with a different file. Most providers' onChange
    // appends to the existing list (same as picking a second file
    // via the paperclip). For image-only destinations we use a
    // second image so the test still exercises accumulation.
    const secondAttachment: AskAttachment = accepts(provider, 'text')
      ? {
          data: '## second\n\nadded in a separate call',
          kind: 'text',
          mimeType: 'text/markdown',
          filename: 'second.md',
        }
      : {
          data: TINY_PNG_DATA_URL,
          kind: 'image',
          mimeType: 'image/png',
          filename: 'second.png',
        };
    const r2 = await callAskRuntime(page, [secondAttachment], '', false);
    expect(r2.ok, r2.error).toBe(true);

    // Match the 10 s budget the rest of this file uses; the chip
    // re-renders briefly when the second attachment lands.
    await expect(provider.imageAttachmentLocator(page, 'first.png')).toBeVisible({
      timeout: 10_000,
    });
    if (accepts(provider, 'text')) {
      await expect(provider.fileAttachmentLocator!(page, 'second.md')).toBeVisible({
        timeout: 10_000,
      });
    } else {
      await expect(provider.imageAttachmentLocator(page, 'second.png')).toBeVisible({
        timeout: 10_000,
      });
    }
    await expect(provider.allAttachmentsLocator(page)).toHaveCount(2);

    await expect(provider.userMessageLocator(page, RUN_TAG)).toHaveCount(0);
  });

  // ─── Auto-submit end-to-end (the ONE submitting test) ──────────
  //
  // Sends a tagged message verifying the full submit pipeline
  // (file pipe → typing → Send click → conversation update). For
  // text-accepting providers the payload is image + html + selection
  // (or image + html on capped providers like ChatGPT, max 2);
  // image-only destinations get just the image. Title and payload
  // shift accordingly. Keep the prompt short so the response is
  // small — token-consuming run.
  const submitTitle = accepts(provider, 'text')
    ? wantsSelectionAttachment
      ? `${provider.label}: image + html + selection + prompt → message submitted`
      : `${provider.label}: image + html + prompt → message submitted`
    : `${provider.label}: image + prompt → message submitted`;
  test(submitTitle, async () => {
    const page = await openFreshProviderPage();
    await loadAskRuntime(page);
    const ORIGINAL_PROMPT_MARKER = 'PRE-SUBMIT-please-reply-OK';
    const submitAttachments: AskAttachment[] = [
      {
        data: TINY_PNG_DATA_URL,
        kind: 'image',
        mimeType: 'image/png',
        filename: 'test.png',
      },
    ];
    if (accepts(provider, 'text')) {
      submitAttachments.push({
        data: '<html><body><p>fixture html for live test</p></body></html>',
        kind: 'text',
        mimeType: 'text/html',
        filename: 'contents.html',
      });
      if (wantsSelectionAttachment) {
        submitAttachments.push({
          data: '## live test selection\n\nhello world',
          kind: 'text',
          mimeType: 'text/markdown',
          filename: 'selection.md',
        });
      }
    }
    const result = await callAskRuntime(
      page,
      submitAttachments,
      `${RUN_TAG} ${ORIGINAL_PROMPT_MARKER}.`,
      true,
    );
    expect(result.ok, result.error).toBe(true);

    // Verify the provider saw the submit by waiting for our tagged
    // user-message bubble to render.
    await expect(provider.userMessageLocator(page, RUN_TAG)).toBeVisible({
      timeout: 15_000,
    });

    // Post-submit state check. The provider resets the composer
    // (Claude redirects to /chat/<id>; Gemini stays on the same URL
    // but blanks the input). Calling the runtime again should
    // populate a *fresh* composer — confirms our text-extraction
    // reflects live state AND that typePrompt doesn't carry leftover
    // text across the submit boundary.
    const POST_SUBMIT_MARKER = `POST-SUBMIT-MARKER-${Date.now()}`;
    await expect
      .poll(async () => (await provider.readComposerText(page)).trim(), {
        timeout: 15_000,
      })
      .toBe('');

    const r2 = await callAskRuntime(page, [], POST_SUBMIT_MARKER, false);
    expect(r2.ok, r2.error).toBe(true);

    // Stronger than `not.toContain(ORIGINAL_PROMPT_MARKER)`: composer
    // should now contain the new prompt and nothing else.
    const composerText = (await provider.readComposerText(page)).trim();
    expect(composerText).toBe(POST_SUBMIT_MARKER);
  });
}

/**
 * Test that an Ask in a new tab doesn't pick up text the user left
 * unsent earlier. `clearComposerOnEntry` is the provider's own setting,
 * so the test fails if a provider that needs it stops setting it.
 *
 * A user types something, closes the tab without sending, and later runs
 * an image-only Ask. The site restores the old text in the new tab,
 * sometimes after the Ask has finished, so clearing it once at the start
 * isn't always enough.
 */
export function testLeftoverDraft(
  provider: LiveProvider,
  clearComposerOnEntry: boolean | undefined,
  // For a site that only restores drafts for some accounts.
  { skipIfNotRestored = false } = {},
): void {
  const composer = provider.composerSelector ?? provider.selectors.textInput[0];

  test(`${provider.label}: image-only Ask after a prior draft leaves the composer clean`, async () => {
    test.setTimeout(60_000);
    const browser = await getSharedBrowser(provider.label);
    const page = await getSharedProviderPage(browser, provider);
    await page.bringToFront();
    const load = async (): Promise<void> => {
      await page.goto(provider.newTabUrl, { waitUntil: 'domcontentloaded' });
      await waitForComposer(page, provider);
    };

    // Leave a draft, and check that a reload brings it back.
    const draftMarker = `LEFTOVER-DRAFT-${Date.now()}`;
    const draft = page.locator(composer, { hasText: draftMarker });
    await load();
    await provider.resetPage?.(page);
    await clickComposer(page, provider.label, composer);
    await page.keyboard.type(draftMarker, { delay: 20 });
    await expect(draft).toBeVisible();
    await page.waitForTimeout(2_000);
    await load();
    const restored = await draft
      .waitFor({ state: 'visible', timeout: 10_000 })
      .then(() => true, () => false);
    const notRestored = `${provider.label} did not restore the draft, so there is nothing to test`;
    test.skip(!restored && skipIfNotRestored, notRestored);
    expect(restored, notRestored).toBe(true);

    // Load the page again, and make the calls the widget makes for an
    // image-only Ask in a new tab: `clearComposer`, then `attachFile`.
    await load();
    await page.evaluate(fs.readFileSync(ASK_INJECT_PATH, 'utf8'));
    const result = await driveBridge(
      page,
      provider.selectors,
      [
        {
          data: TINY_PNG_DATA_URL,
          kind: 'image',
          mimeType: 'image/png',
          filename: 'test.png',
        },
      ],
      '',
      false,
      clearComposerOnEntry,
    );
    expect(result.ok, result.error).toBe(true);
    await expect(provider.imageAttachmentLocator(page, 'test.png')).toBeVisible({
      timeout: 10_000,
    });

    // The draft must not come back. ChatGPT has been seen adding it about
    // 3 s after the page loads, and may do it again later. `waitFor`
    // also catches text that only shows briefly.
    const leaked = await draft
      .waitFor({ state: 'visible', timeout: 10_000 })
      .then(() => true, () => false);
    expect(leaked, 'the prior draft came back after it was cleared').toBe(false);
    expect((await provider.readComposerText(page)).trim()).toBe('');
  });
}
