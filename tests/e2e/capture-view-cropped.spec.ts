// E2E coverage for the Capture page's "View cropped" action
// (`#view-cropped`, in the More menu) — it replaces the displayed
// image with just the cropped region, as if the capture had been
// taken at that size.
//
// Covered here:
//   - enable rule (needs an active crop) and the natural-size /
//     edit-stack effects of a click;
//   - re-cropping the already-cropped image (crop-of-a-crop);
//   - a Box edit surviving the re-frame with re-mapped percentages,
//     and one that falls entirely outside being dropped without
//     changing the edit flags the save would report;
//   - Undo restoring the full-size image and the crop edit, and Redo
//     re-applying the re-frame so it can be undone again;
//   - Reset returning to the original capture from any crop depth,
//     and the saved record that follows carrying no crop flag;
//   - the More menu's open / dismiss behaviour, which is what makes
//     both items reachable.

import fs from 'node:fs';
import { PNG } from 'pngjs';
import { test, expect } from '../fixtures/extension';
import {
  configureAndCapture,
  dragRect,
  findCapturedDownload,
  openDetailsFlow,
  readLatestRecord,
} from './details-helpers';
import {
  clickMoreMenuItem,
  readEditFlags,
  readEditKinds,
  readEffectiveCrop,
  readLastBounds,
} from './capture-drawing-helpers';

// Natural (intrinsic) pixel size of the preview image — this is what
// View cropped rewrites.
async function readNaturalSize(
  capturePage: import('@playwright/test').Page,
): Promise<{ w: number; h: number }> {
  return capturePage.evaluate(() => {
    const img = document.getElementById('preview') as HTMLImageElement;
    return { w: img.naturalWidth, h: img.naturalHeight };
  });
}

// Open the Capture page and start recording which `src` the preview
// image last fired `load` for. `waitForImageSwap` needs that record:
// `naturalWidth` alone changes before the `load` event, and the page
// re-fits the image to the window in its own `load` listener. A drag
// started in that gap measures the old overlay box and draws the crop
// in the wrong place. This listener is added after the page's own, so
// once it has fired for the current `src`, the re-fit is done too.
async function openViewCropFlow(
  ...args: Parameters<typeof openDetailsFlow>
): ReturnType<typeof openDetailsFlow> {
  const flow = await openDetailsFlow(...args);
  await flow.capturePage.evaluate(() => {
    const img = document.getElementById('preview') as HTMLImageElement;
    img.addEventListener('load', () => {
      (window as unknown as { __previewLoadedSrc?: string }).__previewLoadedSrc = img.src;
    });
  });
  return flow;
}

// Wait until the preview image has loaded and laid out its current
// `src`. Every View cropped / Undo / Reset click swaps the data URL,
// and both the natural-size assertions and the next drag have to run
// against the new image.
async function waitForImageSwap(
  capturePage: import('@playwright/test').Page,
): Promise<void> {
  await capturePage.waitForFunction(() => {
    const img = document.getElementById('preview') as HTMLImageElement;
    return (window as unknown as { __previewLoadedSrc?: string }).__previewLoadedSrc === img.src;
  });
}

// `waitForImageSwap`, plus a check that the new image has the
// expected natural width. A new crop needs a `tolerance` of 1, because
// its edges can land a pixel off depending on the page's layout.
async function waitForNaturalWidth(
  capturePage: import('@playwright/test').Page,
  expected: number,
  tolerance = 0,
): Promise<void> {
  await waitForImageSwap(capturePage);
  const { w } = await readNaturalSize(capturePage);
  expect(Math.abs(w - expected), `width ${w}, expected ${expected}`).toBeLessThanOrEqual(tolerance);
}

test('view cropped: re-frames the image around the crop and Undo restores it', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openViewCropFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
    'shrink-target.html',
  );
  const btn = capturePage.locator('#view-cropped');

  // No crop drawn yet — nothing to re-frame.
  await expect(btn).toBeDisabled();

  const full = await readNaturalSize(capturePage);

  // Draw a crop over the middle half of the image on each axis.
  await capturePage.locator('#tool-crop').click();
  await dragRect(capturePage, { xPct: 0.25, yPct: 0.25 }, { xPct: 0.75, yPct: 0.75 });
  expect(await readEffectiveCrop(capturePage)).not.toBeNull();
  await expect(btn).toBeEnabled();

  await clickMoreMenuItem(capturePage, '#view-cropped');
  await waitForImageSwap(capturePage);

  // The base image is now the crop: half the width and height (±1px
  // for the crop percentages rounding to whole pixels), and the crop
  // edit is gone — it's been realised in the pixels.
  const cropped = await readNaturalSize(capturePage);
  expect(Math.abs(cropped.w - full.w / 2)).toBeLessThanOrEqual(1);
  expect(Math.abs(cropped.h - full.h / 2)).toBeLessThanOrEqual(1);
  expect(await readEditKinds(capturePage)).toEqual([]);
  expect(await readEffectiveCrop(capturePage)).toBeNull();
  // With no crop left, the button goes back to disabled.
  await expect(btn).toBeDisabled();

  // Undo puts the full-size capture back, crop edit and all.
  await capturePage.locator('#undo').click();
  await waitForNaturalWidth(capturePage, full.w);
  expect(await readEditKinds(capturePage)).toEqual(['crop']);
  const restored = await readEffectiveCrop(capturePage);
  expect(restored).not.toBeNull();
  expect(restored!.w).toBeGreaterThan(40);
  expect(restored!.w).toBeLessThan(60);
  await expect(btn).toBeEnabled();

  await openerPage.close();
});

test('view cropped: Ctrl+Y re-applies an undone re-frame, undoably', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openViewCropFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
    'shrink-target.html',
  );
  const full = await readNaturalSize(capturePage);

  await capturePage.locator('#tool-crop').click();
  await dragRect(capturePage, { xPct: 0.25, yPct: 0.25 }, { xPct: 0.75, yPct: 0.75 });
  await clickMoreMenuItem(capturePage, '#view-cropped');
  await waitForImageSwap(capturePage);
  const cropped = await readNaturalSize(capturePage);
  await capturePage.locator('#undo').click();
  await waitForNaturalWidth(capturePage, full.w);

  // This is the path the whole snapshot design exists for: redo has
  // to swap the base image back *and* re-install `viewCropStack` /
  // `viewCropPct`, none of which an edit-kinds assertion can see.
  await capturePage.keyboard.press('ControlOrMeta+y');
  await waitForNaturalWidth(capturePage, cropped.w);
  expect(await readNaturalSize(capturePage)).toEqual(cropped);
  // The crop edit is consumed by the re-frame, exactly as on the
  // original click.
  expect(await readEditKinds(capturePage)).toEqual([]);
  expect(await readEffectiveCrop(capturePage)).toBeNull();
  await expect(capturePage.locator('#view-cropped')).toBeDisabled();

  // And the re-done op is undoable again — the assertion that fails
  // if redo restored the picture but not the stack behind it.
  await capturePage.keyboard.press('ControlOrMeta+z');
  await waitForNaturalWidth(capturePage, full.w);
  expect(await readEditKinds(capturePage)).toEqual(['crop']);
  expect(await readEffectiveCrop(capturePage)).not.toBeNull();

  await openerPage.close();
});

test('view cropped: crops again inside the already-cropped image', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openViewCropFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
    'shrink-target.html',
  );
  const full = await readNaturalSize(capturePage);

  await capturePage.locator('#tool-crop').click();
  await dragRect(capturePage, { xPct: 0.25, yPct: 0.25 }, { xPct: 0.75, yPct: 0.75 });
  await clickMoreMenuItem(capturePage, '#view-cropped');
  await waitForNaturalWidth(capturePage, Math.round(full.w / 2), 1);

  // A second crop, drawn over the middle half of what's left, halves
  // the image again — the new picture is the whole coordinate space
  // as far as the crop tool is concerned.
  await dragRect(capturePage, { xPct: 0.25, yPct: 0.25 }, { xPct: 0.75, yPct: 0.75 });
  await clickMoreMenuItem(capturePage, '#view-cropped');
  await waitForImageSwap(capturePage);
  const twice = await readNaturalSize(capturePage);
  expect(Math.abs(twice.w - full.w / 4)).toBeLessThanOrEqual(1);
  expect(Math.abs(twice.h - full.h / 4)).toBeLessThanOrEqual(1);

  await openerPage.close();
});

test('view cropped: Reset returns to the original capture from a crop-of-a-crop', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openViewCropFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
    'shrink-target.html',
  );
  const full = await readNaturalSize(capturePage);
  const reset = capturePage.locator('#reset');

  // A box, then two nested View cropped ops — Reset has to undo all
  // of it in one click, not just the edits.
  await dragRect(capturePage, { xPct: 0.3, yPct: 0.3 }, { xPct: 0.5, yPct: 0.5 });
  await capturePage.locator('#tool-crop').click();
  await dragRect(capturePage, { xPct: 0.25, yPct: 0.25 }, { xPct: 0.75, yPct: 0.75 });
  await clickMoreMenuItem(capturePage, '#view-cropped');
  await waitForNaturalWidth(capturePage, Math.round(full.w / 2), 1);
  await dragRect(capturePage, { xPct: 0.25, yPct: 0.25 }, { xPct: 0.75, yPct: 0.75 });
  await clickMoreMenuItem(capturePage, '#view-cropped');
  await waitForNaturalWidth(capturePage, Math.round(full.w / 4), 1);

  await reset.click();
  await waitForNaturalWidth(capturePage, full.w);
  expect(await readEditKinds(capturePage)).toEqual([]);
  expect(await readEffectiveCrop(capturePage)).toBeNull();
  // Nothing left to reset and no crop to re-frame. Undo stays live
  // — Reset is one undoable step (covered by the next test).
  await expect(reset).toBeDisabled();
  await expect(capturePage.locator('#view-cropped')).toBeDisabled();

  // The save that follows is the untouched capture: full-size pixels
  // and no `isCropped` flag left over from the discarded re-frames.
  await configureAndCapture(capturePage, { saveScreenshot: true, saveHtml: false });
  const sw = await getServiceWorker();
  const record = await readLatestRecord(sw);
  expect(record.screenshot?.isCropped).toBeUndefined();
  const png = PNG.sync.read(fs.readFileSync(await findCapturedDownload(sw, '.png')));
  expect(png.width).toBe(full.w);
  expect(png.height).toBe(full.h);

  await openerPage.close();
});

test('view cropped: Undo of a Reset brings the whole crop stack back', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openViewCropFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
    'shrink-target.html',
  );
  const full = await readNaturalSize(capturePage);
  const undo = capturePage.locator('#undo');

  // Box, then two nested re-frames — the same state the previous
  // test resets, but here we put it all back.
  await dragRect(capturePage, { xPct: 0.3, yPct: 0.3 }, { xPct: 0.5, yPct: 0.5 });
  await capturePage.locator('#tool-crop').click();
  await dragRect(capturePage, { xPct: 0.25, yPct: 0.25 }, { xPct: 0.75, yPct: 0.75 });
  await clickMoreMenuItem(capturePage, '#view-cropped');
  await waitForNaturalWidth(capturePage, Math.round(full.w / 2), 1);
  await dragRect(capturePage, { xPct: 0.25, yPct: 0.25 }, { xPct: 0.75, yPct: 0.75 });
  await clickMoreMenuItem(capturePage, '#view-cropped');
  await waitForNaturalWidth(capturePage, Math.round(full.w / 4), 1);

  await capturePage.locator('#reset').click();
  await waitForNaturalWidth(capturePage, full.w);

  // One Undo lands back at the twice-cropped image with the box
  // still on it — Reset is a single step, not a hole in the history.
  await undo.click();
  await waitForNaturalWidth(capturePage, Math.round(full.w / 4), 1);
  expect(await readEditKinds(capturePage)).toEqual(['rect']);

  // And the restored history keeps unwinding from there, so the
  // re-frames didn't come back inert: pop the second `viewCrop`
  // marker (back to the half-size image, with the crop that produced
  // the quarter-size one), then that crop's own add op, then the
  // first `viewCrop` marker.
  await undo.click();
  await waitForNaturalWidth(capturePage, Math.round(full.w / 2), 1);
  expect(await readEditKinds(capturePage)).toEqual(['rect', 'crop']);
  await undo.click();
  expect(await readEditKinds(capturePage)).toEqual(['rect']);
  await undo.click();
  await waitForNaturalWidth(capturePage, full.w);
  expect(await readEditKinds(capturePage)).toEqual(['rect', 'crop']);

  await openerPage.close();
});

test('view cropped: a drawn box survives, re-mapped into the new frame', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openViewCropFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
    'shrink-target.html',
  );

  // Box over 40%–60% of the full image…
  await dragRect(capturePage, { xPct: 0.4, yPct: 0.4 }, { xPct: 0.6, yPct: 0.6 });
  // …then crop to 25%–75%, so the box occupies 30%–70% of the crop.
  await capturePage.locator('#tool-crop').click();
  await dragRect(capturePage, { xPct: 0.25, yPct: 0.25 }, { xPct: 0.75, yPct: 0.75 });
  await clickMoreMenuItem(capturePage, '#view-cropped');
  await waitForImageSwap(capturePage);

  expect(await readEditKinds(capturePage)).toEqual(['rect']);
  const box = await readLastBounds(capturePage, 'rect');
  expect(box).not.toBeNull();
  // Generous slack: the drag's start/end land on whole CSS pixels,
  // which don't divide evenly into the percentages above.
  expect(Math.abs(box!.x - 30)).toBeLessThan(4);
  expect(Math.abs(box!.y - 30)).toBeLessThan(4);
  expect(Math.abs(box!.w - 40)).toBeLessThan(6);
  expect(Math.abs(box!.h - 40)).toBeLessThan(6);

  await openerPage.close();
});

test('view cropped: an edit entirely outside the crop is dropped, and Undo brings it back', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openViewCropFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
    'shrink-target.html',
  );
  const full = await readNaturalSize(capturePage);

  // Box in the top-left quadrant, crop the bottom-right one — no
  // overlap at all.
  await dragRect(capturePage, { xPct: 0.1, yPct: 0.1 }, { xPct: 0.35, yPct: 0.35 });
  await capturePage.locator('#tool-crop').click();
  await dragRect(capturePage, { xPct: 0.55, yPct: 0.55 }, { xPct: 0.9, yPct: 0.9 });
  const flagsBefore = await readEditFlags(capturePage);
  expect(flagsBefore).toEqual({
    hasHighlights: false,
    hasRedactions: false,
    isCropped: true,
  });

  await clickMoreMenuItem(capturePage, '#view-cropped');
  await waitForImageSwap(capturePage);

  // Dropped, not just clipped: an invisible edit would still offer
  // itself to Shrink, and with the crop consumed there'd be nothing
  // left to keep it off the saved record's flags.
  expect(await readEditKinds(capturePage)).toEqual([]);
  // Applying the crop can't change what the record says about the
  // image — the same pixels are saved either way.
  expect(await readEditFlags(capturePage)).toEqual(flagsBefore);

  // Undo restores the whole pre-crop state, the box included.
  await capturePage.locator('#undo').click();
  await waitForNaturalWidth(capturePage, full.w);
  expect(await readEditKinds(capturePage)).toEqual(['rect', 'crop']);

  await openerPage.close();
});

test('more menu: opens, and closes on an item, Escape, or a click elsewhere', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openViewCropFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
    'shrink-target.html',
  );
  const menu = capturePage.locator('#more-menu');
  const moreBtn = capturePage.locator('#more');

  await expect(menu).toBeHidden();

  // Toggle open, then shut from the button itself. The outside-click
  // closer has to leave this path alone — if it fired first the menu
  // would close and the button's click would reopen it.
  await moreBtn.click();
  await expect(menu).toBeVisible();
  await moreBtn.click();
  await expect(menu).toBeHidden();

  // Escape.
  await moreBtn.click();
  await expect(menu).toBeVisible();
  await capturePage.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  // A click anywhere else — here the prompt textarea, so the press
  // lands on something unrelated to the palette.
  await moreBtn.click();
  await expect(menu).toBeVisible();
  await capturePage.locator('#prompt-text').click();
  await expect(menu).toBeHidden();

  // Picking an item closes it too (Shrink box is enabled in Crop
  // mode, which falls back to the full image).
  await capturePage.locator('#tool-crop').click();
  await clickMoreMenuItem(capturePage, '#shrink');
  await expect(menu).toBeHidden();

  await openerPage.close();
});

test('more menu: slides up rather than running off the bottom of the window', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openViewCropFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
    'shrink-target.html',
  );
  const menu = capturePage.locator('#more-menu');

  // Read the menu's geometry alongside the position it *would* have
  // taken with the plain button alignment, so the assertions can tell
  // "the clamp moved it" from "it happened to fit anyway".
  const readPlacement = async (): Promise<{
    top: number; bottom: number; height: number;
    buttonTop: number; viewportH: number; docH: number;
  }> => capturePage.evaluate(() => {
    const r = document.getElementById('more-menu')!.getBoundingClientRect();
    const b = document.getElementById('more')!.getBoundingClientRect();
    return {
      top: r.top,
      bottom: r.bottom,
      height: r.height,
      buttonTop: b.top,
      viewportH: document.documentElement.clientHeight,
      docH: document.documentElement.scrollHeight,
    };
  });

  // A short window puts the More… button near the bottom edge, which
  // is where button-aligned placement used to push the menu past the
  // window and pop a page scrollbar.
  await capturePage.setViewportSize({ width: 1100, height: 560 });
  // Document height with the menu closed. The capture page is taller
  // than this window on its own, so the regression to pin isn't "no
  // scrollbar" — it's that opening the menu doesn't *add* to the
  // scrollable height.
  const closedDocH = await capturePage.evaluate(
    () => document.documentElement.scrollHeight,
  );
  await capturePage.locator('#more').click();
  await expect(menu).toBeVisible();

  const fits = await readPlacement();
  // Precondition for the rest: the menu fits this window, and button
  // alignment alone would *not* have fit — otherwise the assertions
  // below would pass with the clamp deleted.
  expect(fits.height).toBeLessThan(fits.viewportH);
  expect(fits.buttonTop + fits.height).toBeGreaterThan(fits.viewportH);
  // So it must have slid up, landing fully inside with its margin…
  expect(fits.top).toBeLessThan(fits.buttonTop);
  expect(fits.bottom).toBeLessThanOrEqual(fits.viewportH - 4);
  expect(fits.top).toBeGreaterThanOrEqual(0);
  // …without extending the page to hold it, which is the regression
  // this exists to prevent.
  expect(fits.docH).toBeLessThanOrEqual(closedDocH);

  // Resizing with the menu open re-places it rather than leaving it
  // wherever the open-time window put it. The re-place happens on the
  // `resize` event, which the browser dispatches after
  // `setViewportSize` has already resolved — so poll for it rather
  // than measuring straight away.
  await capturePage.setViewportSize({ width: 1100, height: 400 });
  await expect(menu).toBeVisible();
  await capturePage.waitForFunction(() => {
    const r = document.getElementById('more-menu')!.getBoundingClientRect();
    return r.bottom <= document.documentElement.clientHeight - 4;
  });
  const resized = await readPlacement();
  // It had to slide further up than the 560px placement did.
  expect(resized.top).toBeLessThan(fits.top);
  expect(resized.bottom).toBeLessThanOrEqual(resized.viewportH - 4);
  expect(resized.top).toBeGreaterThanOrEqual(0);

  // A window shorter than the menu can satisfy neither edge. The
  // guarantee that survives is that the *head* of the list is on
  // screen: pinned to the top, overflowing the bottom into the old
  // scrollbar behaviour — rather than the whole menu below the fold.
  await capturePage.setViewportSize({ width: 1100, height: 140 });
  await expect(menu).toBeVisible();
  // Within a pixel of 0, not exactly 0: the clamp's own early exit is
  // a sub-pixel threshold, and `getBoundingClientRect` reports
  // layout-snapped fractions.
  await capturePage.waitForFunction(
    () => Math.abs(document.getElementById('more-menu')!.getBoundingClientRect().top) < 1,
  );
  const pinned = await readPlacement();
  expect(pinned.height).toBeGreaterThan(pinned.viewportH);
  expect(Math.abs(pinned.top)).toBeLessThan(1);
  expect(pinned.bottom).toBeGreaterThan(pinned.viewportH);

  await openerPage.close();
});
