// Live tests for the Ask injection library against real google.com.
//
// Doesn't use the shared `runLiveSuite` harness because Google
// fundamentally diverges from the chat providers:
//
//   - Submit navigates the tab off `google.com` to `/search?q=…`,
//     dropping the IIFE-loaded bridge listener. The shared suite's
//     post-submit "call the runtime again" check would never
//     re-resolve.
//   - There's no conversation surface, so most of the shared suite's
//     locators (`userMessageLocator`, `fileAttachmentLocator`) don't
//     have a meaningful Google analogue.
//   - In production this is a `newTabOnly` provider — the user always
//     gets a fresh google.com tab, so two-call accumulation is moot.
//
// Three focused tests instead: the selectors smoke check, an
// image-attaches-no-submit case, and an image + prompt → submit case
// that verifies the page actually navigates to `/search?q=…`.
//
// As with the other live specs, this attaches to the test browser
// over CDP and never launches its own. Setup lives in
// `docs/ask-live-tests.md`.

import fs from 'node:fs';
import path from 'node:path';
import {
  test as base,
  expect,
  chromium,
  type Browser,
  type Page,
} from '@playwright/test';
import { googleProvider } from '../../src/ask/google.js';
import { driveBridge, type AskAttachment } from './lib/bridge.js';
import { waitForComposer } from './lib/popups.js';

const CDP_ENDPOINT = process.env.SEE_LIVE_CDP_ENDPOINT ?? 'http://127.0.0.1:9222';
const REPO_ROOT = path.resolve(
  path.dirname(new URL(import.meta.url).pathname),
  '../..',
);
const ASK_INJECT_PATH = path.join(REPO_ROOT, 'dist/ask-inject.js');

const SELECTORS = googleProvider.selectors;
const COMPOSER = SELECTORS.textInput[0];

// Google's post-upload attachment chip. Not part of the provider's
// selector set — the runtime never needs it — but it's the one
// stable, non-obfuscated hook the page renders once it has accepted
// an image, so the test uses it to confirm ingestion.
// The newer layout also shows a labelled thumbnail, which can appear
// first. Use `.first()`, since both can match for a single image.
const ATTACHMENT_CHIP =
  'button[aria-label="Remove file attachment"], img[alt="Thumbnail for file attachment"]';

// 1×1 transparent PNG — smallest valid image, keeps Google's image-
// search server-side traffic minimal.
const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+P+/HgAFhAJ/wlseKgAAAABJRU5ErkJggg==';

let SHARED_BROWSER: Browser | null = null;
let SHARED_PAGE: Page | null = null;
let askInjectSrc: string;

// Drops the CDP connection at worker teardown so Playwright deletes
// its `/tmp/playwright-artifacts-*` dir. See the matching fixture in
// `lib/live-suite.ts` for why this can't be an `afterAll`.
const test = base.extend<object, { disconnectBrowser: void }>({
  disconnectBrowser: [
    async ({}, use) => {
      await use();
      const browser = SHARED_BROWSER;
      SHARED_BROWSER = null;
      SHARED_PAGE = null;
      await browser?.close().catch(() => {});
    },
    { scope: 'worker', auto: true },
  ],
});

async function getBrowser(): Promise<Browser> {
  if (SHARED_BROWSER && SHARED_BROWSER.isConnected()) return SHARED_BROWSER;
  try {
    SHARED_BROWSER = await chromium.connectOverCDP(CDP_ENDPOINT, { timeout: 15_000 });
    return SHARED_BROWSER;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Could not attach to test browser at ${CDP_ENDPOINT}: ${msg}\n\n` +
        `Launch it first:\n` +
        `  scripts/open-test-browser.sh\n` +
        `then rerun.`,
    );
  }
}

// Reuse a single google.com tab across tests, like `live-suite.ts`
// does for chat providers — opening fresh tabs each time pays a slow
// CDP raise per test and bloats the browser window list.
async function getGooglePage(browser: Browser): Promise<Page> {
  if (SHARED_PAGE && !SHARED_PAGE.isClosed()) return SHARED_PAGE;
  const ctx = browser.contexts()[0];
  if (!ctx) throw new Error('CDP browser has no contexts');
  const start = new URL(googleProvider.newTabUrl);
  for (const p of ctx.pages()) {
    if (p.isClosed()) continue;
    let parsed: URL;
    try {
      parsed = new URL(p.url());
    } catch {
      continue;
    }
    if (parsed.host === start.host && parsed.pathname === start.pathname) {
      SHARED_PAGE = p;
      return p;
    }
  }
  SHARED_PAGE = await ctx.newPage();
  return SHARED_PAGE;
}

async function openFreshGooglePage(): Promise<Page> {
  const browser = await getBrowser();
  const page = await getGooglePage(browser);
  // Same reason as the shared suite's `openFreshProviderPage`:
  // the tab may be behind another provider's, and pages defer
  // rendering work while hidden.
  await page.bringToFront();
  // Fresh DOM each test — submitting in test 3 navigates to
  // `/search?...`, so without the goto subsequent runs would land on
  // a results page without the homepage's file input.
  await page.goto(googleProvider.newTabUrl, { waitUntil: 'domcontentloaded' });
  await waitForComposer(page, {
    label: 'Google',
    waitForComposerReady: (p) =>
      expect(p.locator(COMPOSER)).toBeVisible({ timeout: 30_000 }),
  });
  return page;
}

async function loadRuntime(page: Page): Promise<void> {
  await page.evaluate(askInjectSrc);
}

function callRuntime(
  page: Page,
  attachments: AskAttachment[],
  promptText: string,
  autoSubmit: boolean,
): Promise<{ ok: boolean; error?: string }> {
  return driveBridge(page, googleProvider.selectors, attachments, promptText, autoSubmit);
}

test.beforeAll(async () => {
  if (!fs.existsSync(ASK_INJECT_PATH)) {
    throw new Error(
      `Build the extension first — ${ASK_INJECT_PATH} not found.\n` +
        `Run: pnpm run build`,
    );
  }
  askInjectSrc = fs.readFileSync(ASK_INJECT_PATH, 'utf8');
  await getBrowser();
});

test.afterAll(async () => {
  // Park the page back on google.com so the next run finds it via
  // the start-URL loop and skips `newPage`. Mirrors the shared suite.
  if (SHARED_PAGE && !SHARED_PAGE.isClosed()) {
    try {
      await SHARED_PAGE.goto(googleProvider.newTabUrl, {
        waitUntil: 'domcontentloaded',
      });
    } catch {
      // Tab may have been closed mid-test; ignore.
    }
  }
});

test('Google: selectors match the real DOM', async () => {
  const page = await openFreshGooglePage();
  // File input is in the initial DOM (no preFileInputClicks chain).
  // Walk the ranked list and require *some* selector to match.
  let fileFound = false;
  for (const sel of SELECTORS.fileInput) {
    if ((await page.locator(sel).count()) > 0) {
      fileFound = true;
      break;
    }
  }
  expect(fileFound, 'no file-input selector matched').toBe(true);

  await expect(page.locator(SELECTORS.textInput[0])).toBeVisible();

  // Some accounts only have a usable submit button once there's
  // something in the box.
  await page.locator(COMPOSER).fill('x');
  await expect
    .poll(
      async () => {
        for (const sel of SELECTORS.submitButton) {
          if ((await page.locator(sel).count()) > 0) return true;
        }
        return false;
      },
      { timeout: 10_000, message: 'no submit-button selector matched' },
    )
    .toBe(true);
});

test('Google: image attaches, no submit', async () => {
  const page = await openFreshGooglePage();
  await loadRuntime(page);

  // Google's change handler consumes the file and resets the input
  // (the usual "clear it so re-picking the same file fires change
  // again" pattern), so reading `input.files` after the runtime
  // returns always sees 0. Snapshot the file list from inside a
  // `change` listener instead.
  //
  // The listener is on `window`, in the capture phase, so it runs before
  // Google's handlers and works for whichever input the runtime picks.
  await page.evaluate(() => {
    const w = window as unknown as { __swisSeenFiles?: string[][] };
    w.__swisSeenFiles = [];
    window.addEventListener(
      'change',
      (e) => {
        const input = e.target as HTMLInputElement;
        if (input.type !== 'file') return;
        w.__swisSeenFiles!.push([...(input.files ?? [])].map((f) => f.name));
      },
      true,
    );
  });

  const result = await callRuntime(
    page,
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
  );
  expect(result.ok, result.error).toBe(true);

  const seenFiles = await page.evaluate(
    () => (window as unknown as { __swisSeenFiles?: string[][] }).__swisSeenFiles ?? [],
  );
  expect(seenFiles).toEqual([['test.png']]);

  // …and Google actually ingested it: the composer grows a
  // remove-attachment control once the upload is accepted. Asserting
  // this too means a silent server-side rejection can't pass just
  // because the input dispatch looked fine.
  await expect(page.locator(ATTACHMENT_CHIP).first()).toBeVisible({ timeout: 10_000 });

  // Composer is empty — the runtime only attached the file, didn't
  // type anything.
  const text = await page.locator(COMPOSER).inputValue();
  expect(text).toBe('');

  // Confirm the page didn't navigate (we never asked for submit).
  expect(new URL(page.url()).pathname).toBe('/');
});

test('Google: image + prompt → submit navigates to /search', async () => {
  const page = await openFreshGooglePage();
  await loadRuntime(page);

  const PROMPT_MARKER = `seewhatisee-live-${Date.now()}`;
  const result = await callRuntime(
    page,
    [
      {
        data: TINY_PNG_DATA_URL,
        kind: 'image',
        mimeType: 'image/png',
        filename: 'test.png',
      },
    ],
    PROMPT_MARKER,
    true,
  );
  expect(result.ok, result.error).toBe(true);

  // After submit the form GETs `/search?...&q=<marker>`. Wait for the
  // navigation to land — Google occasionally inserts an interstitial
  // before resolving, so be generous.
  await page.waitForURL(/\/search\?/, { timeout: 15_000 });
  const finalUrl = new URL(page.url());
  expect(finalUrl.pathname).toBe('/search');
  expect(finalUrl.searchParams.get('q')).toBe(PROMPT_MARKER);
});
