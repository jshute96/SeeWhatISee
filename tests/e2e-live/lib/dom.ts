// Helpers shared by the live specs' `resetPage` hooks.

import { expect, type Locator, type Page } from '@playwright/test';

/** Empty the composer, and keep it empty for a second, since a site can
 *  take a moment to restore an unsent draft. `removeButtons` are the
 *  ones that remove leftover attachments. */
export async function clearRestoredDraft(
  page: Page,
  composer: string,
  removeButtons?: Locator,
): Promise<void> {
  for (let quiet = 0, tries = 0; quiet < 4; tries++) {
    expect(tries, 'the composer keeps getting its old content back').toBeLessThan(30);
    const text = await page.locator(composer).evaluate((el) => el.textContent ?? '');
    const attachments = (await removeButtons?.count()) ?? 0;
    if (text.trim() === '' && attachments === 0) quiet++;
    else {
      quiet = 0;
      // Click from inside the page, since some of these buttons can't be
      // clicked with the mouse until the attachment is hovered.
      await removeButtons?.evaluateAll((buttons) =>
        buttons.forEach((b) => (b as HTMLElement).click()));
      await page.evaluate(clearContentEditable, composer);
    }
    await page.waitForTimeout(250);
  }
}

/** Empty a contenteditable composer (ProseMirror & friends).
 *
 *  Scopes the selection to the composer with a `Range` rather than
 *  reaching for `execCommand('selectAll')`. That matters for speed,
 *  not just tidiness: `selectAll` after `focus()` still selects the
 *  whole document on claude.ai and takes ~10 s to round-trip, once
 *  per test. The range-scoped version is effectively instant.
 *
 *  `execCommand('delete')` (rather than clearing `innerHTML`) is
 *  deliberate — it routes through the editor's own input handling,
 *  so the editor's model stays in sync with the DOM, and it mirrors
 *  the runtime's `typePrompt` path.
 *
 *  This runs in the page, through `page.evaluate`, so it can't use
 *  imports or anything else outside the function.
 */
export function clearContentEditable(selector: string): void {
  const composer = document.querySelector<HTMLElement>(selector);
  if (!composer) return;
  composer.focus();
  const range = document.createRange();
  range.selectNodeContents(composer);
  const selection = window.getSelection();
  if (!selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
  document.execCommand('delete');
}
