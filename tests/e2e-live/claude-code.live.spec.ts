// Live tests for the Ask injection library against real
// `claude.ai/code` (Claude Code) — the agentic-coding sub-product
// that shares claude.ai's host but ships an image-only composer.
//
// In production it's not a separate `AskProvider`; it's a `urlVariants`
// entry on the regular Claude provider that narrows accepted kinds
// to `['image']`. This spec drives the runtime against the live
// `/code` URL, mirrors the same image-only constraint via
// `acceptedAttachmentKinds`, and reuses Claude's runtime selectors
// wholesale (the agentic UI shares the file input + ProseMirror
// composer + Send button shape). The DOM-verification helpers are
// different, and cover an older layout with `epitaxy-*` classes and a
// newer one with `data-cds-*` attributes.
//
// Setup quirks:
//
// - The test account needs a plan that includes Claude Code. Without
//   one, `claude.ai/code` redirects to an upgrade page, and
//   `blockedPage` fails the tests with a message about it.
// - Claude Code's Send button stays disabled until a repo is
//   selected. The test browser's persistent profile must have a
//   session set up at least once (any repo) before this spec will
//   pass — `claude.ai/code` will then redirect to the most recent
//   `/code/session_<id>` on first navigation.
// - `claude.ai/code` is a sticky URL: navigating back to it lands
//   you on the existing session with the prior composer state
//   intact (queued prompts, attached files). The default
//   `goto`-between-tests pattern would leak that state across
//   tests AND pay a slow page reload each time, so this spec
//   provides a `resetPage` hook that clears state in-place
//   (composer text + attachment pills) without navigating.

import { expect, type Locator, type Page } from '@playwright/test';
import { claudeProvider } from '../../src/ask/claude.js';
import { clearRestoredDraft } from './lib/dom.js';
import { runLiveSuite } from './lib/live-suite.js';
import type { LiveProvider } from './lib/types.js';

const SELECTORS = claudeProvider.selectors;
const COMPOSER = SELECTORS.textInput[0];
// The wrapper around each attachment, in the older and the newer layout.
const ATTACHMENT_PILL = '[class*="epitaxy-attachment-pill"], [data-cds-attachment]';
const REMOVE_BUTTON =
  'button.epitaxy-pill-remove[aria-label^="Remove "], button[data-cds-attachment-remove]';

const claudeCode: LiveProvider = {
  id: 'claude-code',
  label: 'Claude Code',
  newTabUrl: 'https://claude.ai/code',
  selectors: SELECTORS,
  acceptedAttachmentKinds: ['image'],

  blockedPage: {
    // e.g. `/upgrade?feature=code&returnTo=%2Fcode`
    matches: (url) => url.host === 'claude.ai' && url.pathname === '/upgrade',
    message:
      'claude.ai/code redirected to its upgrade page. The Claude Code tests ' +
      'need a test account with access to Claude Code. Log in to one in the ' +
      'test browser and rerun.',
  },

  async waitForComposerReady(page: Page): Promise<void> {
    // Claude Code redirects `/code` → `/code/session_<id>` once it
    // resolves the user's last repo session, then mounts the
    // composer. ProseMirror is the late-render signal — same as
    // regular Claude.
    await expect(page.locator(COMPOSER)).toBeVisible({ timeout: 30_000 });
  },

  async resetPage(page: Page): Promise<void> {
    // This goes through the page's DOM rather than the mouse and
    // keyboard. The older layout's remove buttons can't be clicked until
    // the pill is hovered, and Control+A collides with Claude Code's own
    // shortcuts.
    await clearRestoredDraft(page, COMPOSER, page.locator(REMOVE_BUTTON));
  },

  imageAttachmentLocator(page: Page, filename: string): Locator {
    // Both layouts give the attachment's filename: the older one as the
    // `aria-label` of the pill's button, and the newer one as hidden text
    // beside the image.
    return page
      .locator(`button[aria-label="${filename}"]`)
      .or(page.locator('[data-cds-attachment]:has(img)', { hasText: filename }));
  },

  // `fileAttachmentLocator` deliberately omitted — Claude Code is
  // image-only via `acceptedAttachmentKinds`, and the shared suite
  // gates its call sites on the same `accepts(provider, 'text')`
  // branch that swaps text payloads for an extra image.

  allAttachmentsLocator(page: Page): Locator {
    return page.locator(ATTACHMENT_PILL);
  },

  userMessageLocator(page: Page, hasText: string): Locator {
    // The older layout has no test ID here, so it's found by the name of
    // its background color variable.
    return page.locator(
      '[class*="ui-user-message-background"], [data-testid="user-message"]',
      { hasText },
    );
  },

  async readComposerText(page: Page): Promise<string> {
    return await page
      .locator(COMPOSER)
      .evaluate((el) => (el as HTMLElement).textContent ?? '');
  },
};

runLiveSuite(claudeCode);
