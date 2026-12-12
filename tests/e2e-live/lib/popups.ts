// Helpers that fail a live test quickly, with a useful message, when the
// site is showing a pop-up or setup page instead of a usable composer:
// age verification, terms to accept, a feature announcement, and so on.
// Someone has to deal with those by hand in the test browser.

import type { Page } from '@playwright/test';
import type { LiveProvider } from './types.js';

/** How long to wait for the composer when no pop-up is showing. */
const COMPOSER_TIMEOUT_MS = 15_000;
/** How long a pop-up can hide the composer, since some close themselves. */
const POPUP_GRACE_MS = 3_000;
/** How long to try clicking the composer. */
const CLICK_TIMEOUT_MS = 5_000;

const POLL_MS = 250;

/** The text of the pop-up showing on the page, or null if there is none. */
async function popupText(page: Page): Promise<string | null> {
  try {
    return await page.evaluate(() => {
      const dialogs = document.querySelectorAll<HTMLElement>(
        'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]',
      );
      for (const d of dialogs) {
        if (!d.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
        // A modal dialog counts if it's in front at the middle of the
        // window. Its own box can have no height, or be taller than the
        // window, so its position isn't checked first.
        const middle = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
        const inFront = d.ariaModal === 'true' && middle !== null && d.contains(middle);
        // Any other dialog counts if it's in front at its own center, and
        // is modal or near the middle of the window. A notice in a corner
        // doesn't stop anyone from using the page.
        const r = d.getBoundingClientRect();
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        const top = document.elementFromPoint(x, y);
        if (!inFront && (!top || !(d.contains(top) || top.contains(d)))) continue;
        const centered =
          Math.abs(x - innerWidth / 2) < innerWidth / 5 &&
          Math.abs(y - innerHeight / 2) < innerHeight / 5;
        if (!inFront && !centered && d.ariaModal !== 'true') continue;
        const text = (d.innerText || d.ariaLabel || '').replace(/\s+/g, ' ').trim();
        return text.slice(0, 200) || '(no text)';
      }
      return null;
    });
  } catch {
    // The page is navigating, so there is nothing to look at yet.
    return null;
  }
}

function popupError(provider: string, text: string): Error {
  return new Error(
    `A pop-up on the ${provider} page is in the way: "${text}"\n` +
      `Deal with it in the test browser and rerun.`,
  );
}

/**
 * Wait for the provider's composer. Throws early if the site shows a
 * pop-up instead, or redirects to the provider's `blockedPage`.
 */
export async function waitForComposer(
  page: Page,
  provider: Pick<LiveProvider, 'label' | 'waitForComposerReady' | 'blockedPage'>,
): Promise<void> {
  let ready = false;
  let failure: unknown;
  provider.waitForComposerReady(page).then(
    () => { ready = true; },
    (e) => { failure = e ?? new Error('composer not ready'); },
  );
  const start = Date.now();
  let popupSince: number | null = null;
  for (;;) {
    if (provider.blockedPage?.matches(new URL(page.url()))) {
      throw new Error(provider.blockedPage.message);
    }
    if (ready) return;
    const popup = await popupText(page);
    if (ready) return;
    if (popup === null) popupSince = null;
    else {
      popupSince ??= Date.now();
      if (Date.now() - popupSince >= POPUP_GRACE_MS) throw popupError(provider.label, popup);
    }
    if (failure) throw failure;
    if (Date.now() - start >= COMPOSER_TIMEOUT_MS) {
      const shown = await page
        .evaluate(() => (document.querySelector<HTMLElement>('main') ?? document.body)
          .innerText.replace(/\s+/g, ' ').trim().slice(0, 200))
        .catch(() => '');
      throw new Error(
        `The ${provider.label} prompt box didn't appear at ${page.url()}.\n` +
          `The page shows: "${shown}"\n` +
          `If it needs a login or some setup, do that in the test browser and rerun. ` +
          `Otherwise the site may have changed, and the selectors need an update.`,
      );
    }
    await page.waitForTimeout(POLL_MS);
  }
}

/** Click the composer, and report a pop-up that covers it. */
export async function clickComposer(
  page: Page,
  provider: string,
  selector: string,
): Promise<void> {
  try {
    await page.locator(selector).click({ timeout: CLICK_TIMEOUT_MS });
  } catch (e) {
    const popup = await popupText(page);
    throw popup === null ? e : popupError(provider, popup);
  }
}
