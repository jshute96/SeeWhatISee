// Live tests for the Ask injection library against real chatgpt.com.
//
// The shared cases live in `lib/live-suite.ts`; this file wires up
// the ChatGPT-specific provider config (selectors imported from
// `src/ask/chatgpt.ts`, plus a few DOM-verification helpers for
// ChatGPT's attachment chips and user messages, in its older and newer
// layouts). Setup lives in `docs/ask-live-tests.md`.

import { expect, type Locator, type Page } from '@playwright/test';
import { chatgptProvider } from '../../src/ask/chatgpt.js';
import { clearRestoredDraft } from './lib/dom.js';
import { runLiveSuite, testLeftoverDraft } from './lib/live-suite.js';
import type { LiveProvider } from './lib/types.js';

const SELECTORS = chatgptProvider.selectors;

// The prompt box in either layout. In the older one, both selectors
// match the same element.
const COMPOSER = SELECTORS.textInput.slice(0, 2).join(', ');

// The wrapper around each attached file, which the Ask code also uses
// to check that an upload arrived. Tailwind's slash-in-class-name means
// it's matched by substring on the `class` attribute.
const FILE_TILE_SELECTOR = SELECTORS.attachmentPreview!.join(', ');

// Matches the per-chip remove button. ChatGPT's aria-label looks like
// `Remove file 1: contents.html` — the leading number is positional
// and re-renumbers as files are added/removed, so we anchor on the
// `: <filename>` suffix. The newer layout uses `Remove contents.html`.
//
// ChatGPT also auto-renames duplicate uploads (when the same filename
// has been uploaded before in this account) to `name(N).ext` — so
// `first.png` re-uploaded ten times becomes `first(10).png`. The
// newer layout adds a date and time instead, for every upload:
// `first(20261211-155534).png`. The regex allows either one between
// the base name and the extension so the test still binds to "this is
// the chip for first.png" without caring about the rename counter.
function removeButton(page: Page, filename: string): Locator {
  const dot = filename.lastIndexOf('.');
  const base = dot >= 0 ? filename.slice(0, dot) : filename;
  const ext = dot >= 0 ? filename.slice(dot) : '';
  const escape = (s: string): string =>
    s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(: |^Remove )${escape(base)}(\\([\\d-]+\\))?${escape(ext)}$`);
  return page.getByRole('button', { name: re });
}

/** Empty the composer, including a draft that ChatGPT restores. */
async function clearChatGptComposer(page: Page): Promise<void> {
  if (SELECTORS.notReadyForFiles) {
    await expect(page.locator(SELECTORS.notReadyForFiles)).toHaveCount(0, { timeout: 10_000 });
  }
  await clearRestoredDraft(
    page,
    COMPOSER,
    page.locator(FILE_TILE_SELECTOR).locator('button[aria-label^="Remove"]'),
  );
}

const chatgpt: LiveProvider = {
  id: 'chatgpt',
  label: 'ChatGPT',
  newTabUrl: chatgptProvider.newTabUrl,
  composerSelector: COMPOSER,
  selectors: SELECTORS,
  // Mirror the production cap so the shared multi-file cases drop
  // their third attachment (the SW refuses sends that exceed it).
  // Reading from `chatgptProvider` keeps the live suite in sync if
  // the production cap ever changes.
  maxAttachmentCount: chatgptProvider.maxAttachmentCount,

  async waitForComposerReady(page: Page): Promise<void> {
    // ProseMirror appears once the composer JS hydrates. Without this
    // wait, the first selector check races ChatGPT's bundle.
    await expect(page.locator(COMPOSER)).toBeVisible({
      timeout: 30_000,
    });
  },

  // ChatGPT restores unsent text on the next load, so text from one
  // test would end up in the next one.
  async resetPage(page: Page): Promise<void> {
    await clearChatGptComposer(page);
  },

  // Image attachments render the same chip wrapper as files but with
  // an inline `<img>` preview inside. Use that as the "this arrived
  // as an image" signal so the test can't be satisfied by an
  // accidentally-uploaded text blob with a `.png` name.
  imageAttachmentLocator(page: Page, filename: string): Locator {
    return page
      .locator(FILE_TILE_SELECTOR, { has: removeButton(page, filename) })
      .filter({ has: page.locator('img') });
  },

  // Non-image chips have the same wrapper but show a filename label
  // and a "File" tag instead of an image preview. Filename match via
  // the remove-button aria-label is the canonical signal.
  fileAttachmentLocator(page: Page, filename: string): Locator {
    return page.locator(FILE_TILE_SELECTOR, {
      has: removeButton(page, filename),
    });
  },

  allAttachmentsLocator(page: Page): Locator {
    return page.locator(FILE_TILE_SELECTOR);
  },

  userMessageLocator(page: Page, hasText: string): Locator {
    // The wrapper around the user's message, in the older and the
    // newer layout.
    return page.locator(
      'div[data-message-author-role="user"], [data-user-message-bubble="true"]',
      { hasText },
    );
  },

  async readComposerText(page: Page): Promise<string> {
    return await page
      .locator(COMPOSER)
      .evaluate((el) => (el as HTMLElement).textContent ?? '');
  },
};

runLiveSuite(chatgpt);
testLeftoverDraft(chatgpt, chatgptProvider.clearComposerOnEntry);
