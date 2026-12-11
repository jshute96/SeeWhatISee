// E2E coverage for the Capture-page zoom modes' sizing math and the
// SVG-overlay stroke widths derived from them. (Other drawing-overlay
// behaviour lives in the `capture-drawing-*.spec.ts` family — this
// file is the home of the zoom × stroke-width seam in particular.)
//
// "1×" means 1 source-CSS-pixel = 1 editor CSS pixel — i.e.
// `naturalSize / window.devicePixelRatio`. The `applyZoom()` Fit
// branch caps at the same target so Fit and 1× match. Stroke widths
// are piecewise in `ratio = renderedW / targetW`, dropping by 1 px
// at each halving below 1×:
//   ratio ≥ 1          → ceil(3·ratio − 0.01)   (3 / 6 / 12 / 24)
//   0.5 ≤ ratio < 1    → 3
//   0.25 ≤ ratio < 0.5 → 2
//   ratio < 0.25       → 1
// The −0.01 epsilon swallows pixel-snap float drift between our
// math and Chrome's `getBoundingClientRect()` readout.
//
// Tests:
//   - Sizing at the real DPR: rendered width tracks targetCssSize × N
//     for each integer zoom; Fit fills the box and never overshoots.
//   - Stroke-width on a drawn rect: 3 / 6 / 12 / 24 at 1× / 2× / 4× / 8×.
//   - DPR-stubbed regression: overriding `window.devicePixelRatio` to
//     2 (clean) and 1.5 (lossy) and re-applying zoom should leave 1×
//     at sw = 3 — the float-drift case the −0.01 epsilon defends.
//   - Fit shrinkage between half- and full-size: stroke holds at 3 px
//     (no premature narrowing).
//   - Fit shrinkage well below half-size: stroke narrows per the
//     piecewise formula and ends up < 3.
//   - Zoom popover dismissal: the button toggles it, and a click
//     anywhere else closes it — shared with the More… menu through
//     `menu-popover.ts`.
//   - Continuous wheel zoom: one 100 px detent multiplies the scale by
//     exp(0.25) ≈ 1.28 (not a jump to the next old ladder rung), two
//     detents compound, and reversing returns to the start.
//   - Pinch vs wheel: the same small deltaY zooms 8× harder when the
//     browser synthesized the Ctrl (a trackpad pinch) than when Ctrl is
//     genuinely held (a high-resolution mouse wheel).
//   - Leaving Fit: the first wheel event continues from the scale Fit
//     was rendering at, and a zero-delta Ctrl+wheel leaves Fit *intact*
//     so it still re-fits on resize.
//   - Alt+± steps by a doubling (deliberately coarser than the wheel).
//   - Zoom-out floors at the Fit scale — shrinking below the size that
//     already fits the window isn't useful, and it leaves bare pane
//     where a Ctrl+wheel would reach the browser's own page zoom.
//   - Cursor-centered: the image pixel under the cursor stays under the
//     cursor across a zoom, including the `.image-wrap` margin offset.
//   - The Zoom button is a static "Zoom…"; the menu's radio is checked
//     only when the scale is actually on a preset (or Fit is armed).
//   - Ctrl+wheel is claimed for the whole region below the main
//     separator (palette, surround, bare page under a short image), not
//     just `.image-box`; above it the event still reaches the browser.
//   - Arrow-key fine pan: while a pan drag is held, each arrow moves
//     `.image-box`'s scroll by one *image* pixel against the arrow
//     direction (the image moves *with* it), snapping that axis onto
//     the image's pixel grid and leaving the other alone; once
//     released, arrows do nothing. Same again for a drag held on the
//     box's scrollbar, and for a Ctrl-left drag (which also checks the
//     press never reaches the prompt textarea's caret).
//   - Pan snap: a drag that brings a drawn box's top-left within the
//     snap radius of the pane's top-left corner parks it flush there;
//     holding Shift bypasses to the un-snapped position, releasing
//     Shift re-snaps, and dragging clear lets go without stickiness.
//     The far-edge pairing (box's right / bottom → pane's right /
//     bottom) gets its own case, and one more covers an arrow-key
//     nudge mid-snap: it drops the snap for the rest of the drag and
//     leaves the other axis's accumulated escape distance intact.

import type { Page } from '@playwright/test';
import { test, expect } from '../fixtures/extension';
import { ALT, openDetailsFlow, dragRect } from './details-helpers';

type ZoomMode = 'fit' | number;

interface SeeStateZoom {
  setZoom: (m: ZoomMode) => void;
  applyZoom: () => void;
  displayScale: () => number;
  targetCssSize: () => { w: number; h: number };
}

async function applyZoomMode(page: Page, mode: ZoomMode): Promise<void> {
  await page.evaluate(
    (m) => (window as unknown as { __seeState: SeeStateZoom }).__seeState.setZoom(m),
    mode,
  );
}

async function readDisplayScale(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { __seeState: SeeStateZoom }).__seeState.displayScale(),
  );
}

async function readTargetCssSize(page: Page): Promise<{ w: number; h: number }> {
  return page.evaluate(
    () => (window as unknown as { __seeState: SeeStateZoom }).__seeState.targetCssSize(),
  );
}

async function readImageMetrics(
  page: Page,
): Promise<{ rendered: number; natural: number; dpr: number }> {
  return page.evaluate(() => {
    const img = document.getElementById('preview') as HTMLImageElement;
    return {
      rendered: img.getBoundingClientRect().width,
      natural: img.naturalWidth,
      dpr: window.devicePixelRatio,
    };
  });
}

// Read the `stroke-width` attribute off the most recently drawn rect
// in the SVG overlay. SVG paint order = document order, so the
// last-of-type entry is the topmost (most recent) rect. The overlay
// is rebuilt every `render()` call, so this reads the *current*
// width — which is what the user sees after a zoom change re-renders
// the same edit.
async function readDrawnRectStrokeWidth(page: Page): Promise<number> {
  return page.evaluate(() => {
    const rects = document.querySelectorAll<SVGRectElement>(
      '#overlay rect[stroke="red"]',
    );
    const rect = rects[rects.length - 1];
    if (!rect) throw new Error('no red rect in overlay');
    return Number(rect.getAttribute('stroke-width'));
  });
}

// Override `window.devicePixelRatio` and re-run `applyZoom()` so the
// page recomputes `targetCssSize()`. `defineProperty` with
// `configurable: true` lets a follow-up override (or restore) replace
// the stub without throwing.
async function stubDpr(page: Page, dpr: number): Promise<void> {
  await page.evaluate((value) => {
    Object.defineProperty(window, 'devicePixelRatio', {
      value,
      configurable: true,
    });
    (window as unknown as { __seeState: SeeStateZoom }).__seeState.applyZoom();
  }, dpr);
}

// Wait until the screenshot has decoded. `applyZoom` is a no-op
// before `naturalWidth` is set; running the test against a 0×0
// preview would assert against meaningless metrics.
async function waitForImageLoaded(page: Page): Promise<void> {
  await page.waitForFunction(
    () =>
      (document.getElementById('preview') as HTMLImageElement | null)
        ?.naturalWidth ?? 0,
    null,
    { timeout: 5000 },
  );
}

test('zoom: 1× / 2× / 4× / 8× render at targetCssSize × N CSS pixels', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);

  const target = await readTargetCssSize(capturePage);
  const { natural, dpr } = await readImageMetrics(capturePage);
  // targetCssSize must equal naturalWidth / DPR by construction.
  expect(target.w).toBeCloseTo(natural / dpr, 4);

  for (const mode of [1, 2, 4, 8] as const) {
    await applyZoomMode(capturePage, mode);
    const m = await readImageMetrics(capturePage);
    // Rendered width is a CSS pixel value, not always integer (style
    // accepts fractional px). Tolerance of 1 px swallows browser
    // pixel-snap; the regression we're guarding is the *2× / DPR×
    // class* of mistake, not sub-pixel layout.
    expect(m.rendered, `rendered width at ${mode}×`).toBeCloseTo(target.w * mode, 0);
    // displayScale lives in the same frame as zoom mode by design.
    expect(await readDisplayScale(capturePage), `displayScale at ${mode}×`)
      .toBeCloseTo(mode, 2);
  }

  await openerPage.close();
});

test('zoom: Fit caps at 1×, never grows past targetCssSize', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);

  await applyZoomMode(capturePage, 'fit');
  const target = await readTargetCssSize(capturePage);
  const { rendered } = await readImageMetrics(capturePage);
  // Fit's `Math.min(1, …)` ceiling means rendered ≤ target.w +
  // sub-pixel slop. A 1 CSS-px tolerance covers pixel-snapping.
  expect(rendered).toBeLessThanOrEqual(target.w + 1);
  // `displayScale` mirrors the same ratio; it must stay ≤ 1.
  expect(await readDisplayScale(capturePage)).toBeLessThanOrEqual(1.0001);

  await openerPage.close();
});

test('zoom: drawn rect stroke-width is ceil(3 × ratio) at 1× / 2× / 4× / 8×', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);

  // Draw the rect once at Fit (the default) where the image fits in
  // the viewport — `dragRect` uses the visible overlay box, so any
  // zoom that overflows the image-box would put parts of the
  // overlay outside the viewport. The edit is stored in percent-
  // coords and re-renders on every `setZoom`, so subsequent zoom
  // changes refresh the stroke-width without redrawing.
  await dragRect(
    capturePage,
    { xPct: 0.3, yPct: 0.3 },
    { xPct: 0.5, yPct: 0.5 },
  );

  // Map of zoom mode → expected sw (3 CSS px at 1×, scaling with
  // mode). The −0.01 epsilon means an exact integer ratio stays
  // at the integer rather than tipping `ceil()` over to integer + 1.
  const expectations: [ZoomMode, number][] = [
    [1, 3],
    [2, 6],
    [4, 12],
    [8, 24],
  ];
  for (const [mode, expected] of expectations) {
    await applyZoomMode(capturePage, mode);
    const sw = await readDrawnRectStrokeWidth(capturePage);
    expect(sw, `stroke-width at ${mode}×`).toBe(expected);
  }

  await openerPage.close();
});

test('zoom: stubbed DPR=2 puts 1× at half the natural pixel width', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);

  // Pretend the editor is on a 2× DPR display. With the real DPR=1
  // capture, naturalWidth equals the source-CSS width — so 1× under
  // the stub should render at half of natural.
  await stubDpr(capturePage, 2);
  await applyZoomMode(capturePage, 1);

  const m = await readImageMetrics(capturePage);
  // m.dpr is the real `window.devicePixelRatio` (the stub from
  // `defineProperty` is reflected here too because it shadows the
  // real getter on `window`). Our code reads exactly that property,
  // so the test of the algebra is honest:
  expect(m.dpr).toBe(2);
  expect(m.rendered).toBeCloseTo(m.natural / 2, 0);
  expect(await readDisplayScale(capturePage)).toBeCloseTo(1, 2);

  await openerPage.close();
});

test('zoom: stubbed DPR=1.5 keeps 1× stroke-width at 3 (epsilon regression)', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);

  // Draw a rect we can read the stroke-width off.
  await dragRect(
    capturePage,
    { xPct: 0.3, yPct: 0.3 },
    { xPct: 0.5, yPct: 0.5 },
  );

  // 1.5 makes `naturalWidth / 1.5` fractional — the case that
  // surfaced the bug at DPR=1.359375 in real-world use. Without the
  // −0.01 epsilon, ratio = 1.0000003 → ceil(3.0000009) = 4. With it,
  // sw stays at 3.
  await stubDpr(capturePage, 1.5);
  await applyZoomMode(capturePage, 1);

  expect(await readDrawnRectStrokeWidth(capturePage)).toBe(3);

  await openerPage.close();
});

test('zoom: Fit between half- and full-size holds stroke-width at 3', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);

  // Draw a rect to read the stroke-width off.
  await dragRect(
    capturePage,
    { xPct: 0.3, yPct: 0.3 },
    { xPct: 0.5, yPct: 0.5 },
  );

  // Force Fit-mode shrinkage above half-size: stub DPR > 1 so
  // `targetCssSize() = naturalWidth / DPR` is *smaller* than
  // naturalWidth, but still larger than the editor viewport (the
  // Playwright fixture's natural width is bigger than the test
  // window's CSS width). DPR = 1.5 lands the Fit ratio comfortably in
  // the half-to-full window — the flat region of the piecewise
  // formula where strokes must NOT narrow (this is the regression
  // the new formula is meant to prevent — the previous
  // `ceil(3·ratio)` formula here would produce sw = 2).
  await stubDpr(capturePage, 1.5);
  await applyZoomMode(capturePage, 'fit');

  const ratio = await readDisplayScale(capturePage);
  // The exact ratio depends on the editor viewport vs naturalWidth,
  // but should land in [0.5, 1] under the standard Playwright
  // viewport / fixture sizes — the flat region of the new formula.
  // (toBeLessThanOrEqual covers the ratio = 1 cap when the Fit
  // ratio would otherwise exceed 1.)
  expect(ratio, `displayScale at Fit/DPR=1.5`).toBeGreaterThanOrEqual(0.5);
  expect(ratio, `displayScale at Fit/DPR=1.5`).toBeLessThanOrEqual(1.0001);
  // In this regime the formula's `max(3, …)` clause keeps the stroke
  // pinned to 3 — the visible behavior the user requested.
  expect(await readDrawnRectStrokeWidth(capturePage), `stroke-width at Fit/DPR=1.5`)
    .toBe(3);

  await openerPage.close();
});

test('zoom: Fit well below half-size narrows stroke-width to <3', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);

  // Draw a rect to read the stroke-width off.
  await dragRect(
    capturePage,
    { xPct: 0.3, yPct: 0.3 },
    { xPct: 0.5, yPct: 0.5 },
  );

  // DPR = 0.25 quadruples targetW, so the Fit ratio drops well below
  // 0.5 (the threshold where the piecewise formula first steps below
  // 3 px). The exact ratio depends on the viewport, so we assert
  // against the same piecewise rule the production code uses rather
  // than a hard-coded number — the regression we're catching is
  // "always 3" at deeply shrunken sizes, not the specific value.
  await stubDpr(capturePage, 0.25);
  await applyZoomMode(capturePage, 'fit');

  const ratio = await readDisplayScale(capturePage);
  expect(ratio, `displayScale at Fit/DPR=0.25`).toBeLessThan(0.5);
  const expected =
    ratio >= 1 ? Math.ceil(3 * ratio - 0.01)
    : ratio >= 0.5 ? 3
    : ratio >= 0.25 ? 2
    : 1;
  expect(await readDrawnRectStrokeWidth(capturePage), `stroke-width at Fit/DPR=0.25`)
    .toBe(expected);
  // And — independent of the formula — we *do* expect it to land
  // narrower than the at-1× default so the regression catches a
  // future change that re-introduces the "always 3" behavior.
  expect(expected).toBeLessThan(3);
  expect(expected).toBeGreaterThanOrEqual(1);

  await openerPage.close();
});

// Scroll geometry of `.image-box` expressed in image pixels: the
// step (one natural image pixel in CSS px), the scroll-content origin
// of the image's top-left, and the fractional image-pixel coordinate
// currently at the pane's top-left corner. The test asserts against
// `px` / `py` — whole numbers after a snap — rather than raw scroll
// offsets, which depend on the zoom level and the wrap's margin.
async function readPanPixelState(page: Page): Promise<{
  stepX: number; stepY: number; px: number; py: number;
}> {
  return page.evaluate(() => {
    const box = document.querySelector('.image-box') as HTMLDivElement;
    const img = document.getElementById('preview') as HTMLImageElement;
    const r = img.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const stepX = r.width / img.naturalWidth;
    const stepY = r.height / img.naturalHeight;
    const originX = r.left - (b.left + box.clientLeft) + box.scrollLeft;
    const originY = r.top - (b.top + box.clientTop) + box.scrollTop;
    return {
      stepX,
      stepY,
      px: (box.scrollLeft - originX) / stepX,
      py: (box.scrollTop - originY) / stepY,
    };
  });
}

test('pan: arrow keys nudge the scroll by one image pixel while a pan drag is held', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);

  // 8× guarantees the image overflows `.image-box` on both axes, so
  // there's scroll range in every direction to nudge into.
  await applyZoomMode(capturePage, 8);

  // Park away from both scroll edges (so a nudge in any direction has
  // somewhere to go) at a deliberately *mid-pixel* offset — the first
  // press has to snap it onto the image's pixel grid.
  await capturePage.evaluate(() => {
    const box = document.querySelector('.image-box') as HTMLDivElement;
    const img = document.getElementById('preview') as HTMLImageElement;
    const r = img.getBoundingClientRect();
    box.scrollLeft = 50 + r.width / img.naturalWidth / 2;
    box.scrollTop = 50 + r.height / img.naturalHeight / 2;
  });
  const start = await readPanPixelState(capturePage);
  // Sanity: the fixture really is off-grid on both axes to begin with
  // — the "perpendicular axis keeps its fraction" assertions below are
  // vacuous otherwise.
  expect(Math.abs(start.px - Math.round(start.px))).toBeGreaterThan(0.1);
  expect(Math.abs(start.py - Math.round(start.py))).toBeGreaterThan(0.1);

  const box = capturePage.locator('.image-box');
  await box.hover();
  // Middle-button press starts the pan; the trigger stays held for the
  // arrow presses (that's the gesture the nudge belongs to).
  await capturePage.mouse.down({ button: 'middle' });

  // Arrow direction = direction the image moves, so the image pixel at
  // the pane's top-left corner goes the opposite way — same convention
  // as the mouse drag. Only the pressed axis snaps: the horizontal
  // press leaves the (still fractional) vertical offset alone.
  await capturePage.keyboard.press('ArrowRight');
  const afterRight = await readPanPixelState(capturePage);
  expect(afterRight.px).toBeCloseTo(Math.round(start.px) - 1, 3);
  expect(afterRight.py).toBeCloseTo(start.py, 3);

  await capturePage.keyboard.press('ArrowDown');
  const afterDown = await readPanPixelState(capturePage);
  expect(afterDown.px).toBeCloseTo(Math.round(start.px) - 1, 3);
  expect(afterDown.py).toBeCloseTo(Math.round(start.py) - 1, 3);

  // One image pixel is one *step* of CSS scroll, not one CSS pixel —
  // at 8× with DPR=1 that's 8 CSS px per press. Measured from an
  // already-snapped state, so the delta is the step alone.
  const readScroll = () =>
    capturePage.evaluate(() => {
      const b = document.querySelector('.image-box') as HTMLDivElement;
      return { left: b.scrollLeft, top: b.scrollTop };
    });
  const snapped = await readScroll();
  await capturePage.keyboard.press('ArrowLeft');
  await capturePage.keyboard.press('ArrowUp');
  const back = await readPanPixelState(capturePage);
  expect(back.px).toBeCloseTo(Math.round(start.px), 3);
  expect(back.py).toBeCloseTo(Math.round(start.py), 3);
  const scrollNow = await readScroll();
  expect(scrollNow.left - snapped.left).toBeCloseTo(start.stepX, 1);
  expect(scrollNow.top - snapped.top).toBeCloseTo(start.stepY, 1);
  expect(start.stepX).toBeGreaterThan(1); // 8× really is a multi-CSS-px step

  await capturePage.mouse.up({ button: 'middle' });

  // After the pan ends, an arrow key no longer moves the image.
  await capturePage.keyboard.press('ArrowRight');
  const afterRelease = await readPanPixelState(capturePage);
  expect(afterRelease.px).toBeCloseTo(back.px, 3);
  expect(afterRelease.py).toBeCloseTo(back.py, 3);

  await openerPage.close();
});

test('pan: arrow keys nudge while a scrollbar drag is held', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await applyZoomMode(capturePage, 8);

  // Mid-gutter point on the vertical scrollbar, plus a starting scroll
  // position away from both edges.
  const grip = await capturePage.evaluate(() => {
    const box = document.querySelector('.image-box') as HTMLDivElement;
    const img = document.getElementById('preview') as HTMLImageElement;
    const ir = img.getBoundingClientRect();
    box.scrollLeft = 50 + ir.width / img.naturalWidth / 2;
    box.scrollTop = 50 + ir.height / img.naturalHeight / 2;
    const r = box.getBoundingClientRect();
    // The content area excludes the scrollbars, so the gap between
    // `clientWidth` and the border-box width *is* the gutter.
    const gutter = r.width - box.clientWidth;
    return { x: r.left + box.clientWidth + gutter / 2, y: r.top + 40, gutter };
  });
  // A zero-width (overlay) scrollbar would make the rest meaningless.
  expect(grip.gutter, 'vertical scrollbar gutter width').toBeGreaterThan(0);

  // While the button is held, the browser can move the image to match
  // the scrollbar thumb, up to a frame or so later. So each key press is
  // measured inside the page, right after the zoom code has handled it.
  await capturePage.evaluate(() => {
    const box = document.querySelector('.image-box') as HTMLDivElement;
    let before = { left: 0, top: 0 };
    const read = (): typeof before => ({ left: box.scrollLeft, top: box.scrollTop });
    const presses: unknown[] = [];
    Object.assign(window, {
      __presses: presses,
      __noteScroll: () => { before = read(); },
    });
    // Added after the zoom code's own listener, so it runs after it.
    window.addEventListener('keydown', (e) => {
      presses.push({ before, after: read(), handled: e.defaultPrevented });
    }, true);
  });
  /** Press a key, and return the scroll position just before and after it. */
  const pressAndMeasure = async (key: string) => {
    await capturePage.evaluate(async () => {
      const w = window as unknown as { __noteScroll: () => void };
      const box = document.querySelector('.image-box') as HTMLDivElement;
      // Wait until the image has stayed still for half a second. A button
      // held on the track scrolls again after a pause.
      for (let still = 0, last = box.scrollTop; still < 30;) {
        await new Promise(requestAnimationFrame);
        still = box.scrollTop === last ? still + 1 : 0;
        last = box.scrollTop;
      }
      w.__noteScroll();
    });
    await capturePage.keyboard.press(key);
    return capturePage.evaluate(() => {
      type Scroll = { left: number; top: number };
      const w = window as unknown as {
        __presses: { before: Scroll; after: Scroll; handled: boolean }[];
      };
      return w.__presses[w.__presses.length - 1];
    });
  };

  // Both reads are from before the press, while the image is still.
  const { stepY, py, px } = await readPanPixelState(capturePage);
  const top = await capturePage.evaluate(
    () => (document.querySelector('.image-box') as HTMLDivElement).scrollTop);
  /** The image pixel at the top of the pane for a scroll offset. */
  const pixelAt = (scrollTop: number): number => py + (scrollTop - top) / stepY;

  await capturePage.mouse.move(grip.x, grip.y);
  await capturePage.mouse.down();
  // A mousedown on the track page-scrolls while one on the thumb
  // doesn't. `before` is read after that has finished, since the nudge is
  // what's under test, not which part of the scrollbar was pressed.
  const nudge = await pressAndMeasure('ArrowUp');
  expect(nudge.handled).toBe(true);
  expect(pixelAt(nudge.after.top)).toBeCloseTo(Math.round(pixelAt(nudge.before.top)) + 1, 1);
  // Vertical press, so the horizontal offset keeps its fraction.
  expect(Math.abs(px - Math.round(px))).toBeGreaterThan(0.1);
  expect(nudge.after.left).toBe(nudge.before.left);

  await capturePage.mouse.up();

  // After the release, an arrow key no longer moves the image.
  const released = await pressAndMeasure('ArrowUp');
  expect(released.handled).toBe(false);
  expect(released.after).toEqual(released.before);

  await openerPage.close();
});

test('pan: Ctrl-left drag arms the nudge, and the press never reaches the prompt', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await applyZoomMode(capturePage, 8);

  // Focus the prompt with the caret parked mid-text: the arrow press
  // has to be swallowed by the pan handler, not move the caret. This
  // is the reason the handler `preventDefault`s unconditionally.
  await capturePage.evaluate(() => {
    const ta = document.getElementById('prompt-text') as HTMLTextAreaElement;
    ta.value = 'hello world';
    ta.focus();
    ta.setSelectionRange(5, 5);
    const box = document.querySelector('.image-box') as HTMLDivElement;
    const img = document.getElementById('preview') as HTMLImageElement;
    const r = img.getBoundingClientRect();
    box.scrollLeft = 50 + r.width / img.naturalWidth / 2;
    box.scrollTop = 50 + r.height / img.naturalHeight / 2;
  });
  const start = await readPanPixelState(capturePage);

  // Ctrl-left is the other pan trigger. It's also the arm where "Ctrl
  // is deliberately not excluded" matters — the gesture holds Ctrl, so
  // every nudge press arrives as Ctrl+Arrow.
  await capturePage.locator('.image-box').hover();
  await capturePage.keyboard.down('Control');
  await capturePage.mouse.down();
  await capturePage.keyboard.press('ArrowRight');
  const nudged = await readPanPixelState(capturePage);
  await capturePage.mouse.up();
  await capturePage.keyboard.up('Control');

  expect(nudged.px).toBeCloseTo(Math.round(start.px) - 1, 3);
  expect(nudged.py).toBeCloseTo(start.py, 3);

  // Caret untouched — Ctrl+ArrowRight would otherwise jump it a word.
  const caret = await capturePage.evaluate(
    () => (document.getElementById('prompt-text') as HTMLTextAreaElement).selectionStart,
  );
  expect(caret).toBe(5);

  await openerPage.close();
});

// Scroll offsets that would park the most-recent red rect's top-left
// flush in the pane's top-left corner — i.e. the snap target the pan
// drag should land on — plus the box's scroll range so the test can
// check it has room to work in.
async function readBoxSnapTarget(page: Page): Promise<{
  left: number; top: number; maxX: number; maxY: number;
}> {
  return page.evaluate(() => {
    const st = (window as unknown as {
      __seeState: {
        lastRectBounds: (k: 'rect') => { x: number; y: number; w: number; h: number } | null;
      };
    }).__seeState;
    const b = st.lastRectBounds('rect');
    if (!b) throw new Error('no rect edit to snap to');
    const box = document.querySelector('.image-box') as HTMLDivElement;
    const img = document.getElementById('preview') as HTMLImageElement;
    const r = img.getBoundingClientRect();
    const br = box.getBoundingClientRect();
    return {
      left: r.left - (br.left + box.clientLeft) + box.scrollLeft + (b.x / 100) * r.width,
      top: r.top - (br.top + box.clientTop) + box.scrollTop + (b.y / 100) * r.height,
      maxX: box.scrollWidth - box.clientWidth,
      maxY: box.scrollHeight - box.clientHeight,
    };
  });
}

// Chrome stores scroll offsets snapped to whole device pixels, so a
// fractional target lands up to half a device pixel away. Assert
// against that tolerance rather than the exact float — the snap is
// still visually flush, and `toBeCloseTo` has no ≤ variant.
function expectScrollNear(actual: number, expected: number, label: string): void {
  expect(Math.abs(actual - expected), `${label}: ${actual} vs ${expected}`)
    .toBeLessThanOrEqual(0.51);
}

async function readScrollPos(page: Page): Promise<{ left: number; top: number }> {
  return page.evaluate(() => {
    const b = document.querySelector('.image-box') as HTMLDivElement;
    return { left: b.scrollLeft, top: b.scrollTop };
  });
}

test('pan: a drag snaps a box edit flush to the pane corner, and Shift bypasses', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);

  // Draw at Fit (the whole overlay is on-screen there), then zoom in
  // so the image overflows and there's scroll range on both axes.
  await dragRect(capturePage, { xPct: 0.3, yPct: 0.3 }, { xPct: 0.6, yPct: 0.6 });
  await applyZoomMode(capturePage, 8);

  const target = await readBoxSnapTarget(capturePage);
  // Start the drag 20 px past the snap on both axes — outside the 8 px
  // radius, so the snap has to be *earned* by the moves below.
  const OFFSET = 20;
  expect(target.left + OFFSET).toBeLessThan(target.maxX);
  expect(target.top + OFFSET).toBeLessThan(target.maxY);
  await capturePage.evaluate((t) => {
    const box = document.querySelector('.image-box') as HTMLDivElement;
    box.scrollLeft = t.left;
    box.scrollTop = t.top;
  }, { left: target.left + OFFSET, top: target.top + OFFSET });

  const boxRect = await capturePage.locator('.image-box').boundingBox();
  if (!boxRect) throw new Error('.image-box has no bounding box');
  const mx = boxRect.x + boxRect.width / 2;
  const my = boxRect.y + boxRect.height / 2;
  await capturePage.mouse.move(mx, my);
  await capturePage.mouse.down({ button: 'middle' });

  // Moving the pointer *down-right* scrolls back up-left by the same
  // amount, so a 14 px move leaves the drag's un-snapped position 6 px
  // from the target — inside the radius, so the view jumps flush.
  await capturePage.mouse.move(mx + 14, my + 14);
  const snapped = await readScrollPos(capturePage);
  expectScrollNear(snapped.left, target.left, 'snapped left');
  expectScrollNear(snapped.top, target.top, 'snapped top');

  // Shift is the page-wide "no snap" modifier. The drag kept tracking
  // the pointer underneath the snap, so bypassing lands exactly where
  // the accumulated movement says — 5 px out after one more step.
  await capturePage.keyboard.down('Shift');
  await capturePage.mouse.move(mx + 15, my + 15);
  const bypassed = await readScrollPos(capturePage);
  expectScrollNear(bypassed.left, target.left + OFFSET - 15, 'bypassed left');
  expectScrollNear(bypassed.top, target.top + OFFSET - 15, 'bypassed top');
  await capturePage.keyboard.up('Shift');

  // Release Shift and the very next move re-snaps.
  await capturePage.mouse.move(mx + 16, my + 16);
  const resnapped = await readScrollPos(capturePage);
  expectScrollNear(resnapped.left, target.left, 'resnapped left');
  expectScrollNear(resnapped.top, target.top, 'resnapped top');

  // Drag well clear and the snap lets go — no stickiness, and the
  // position picks up from the un-snapped track, not from the snap.
  await capturePage.mouse.move(mx + 40, my + 40);
  const released = await readScrollPos(capturePage);
  expectScrollNear(released.left, target.left + OFFSET - 40, 'released left');
  expectScrollNear(released.top, target.top + OFFSET - 40, 'released top');

  await capturePage.mouse.up({ button: 'middle' });
  await openerPage.close();
});

test('pan: the snap also parks a box flush against the pane\'s right / bottom edges', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await dragRect(capturePage, { xPct: 0.3, yPct: 0.3 }, { xPct: 0.6, yPct: 0.6 });
  await applyZoomMode(capturePage, 8);

  // The far-edge pairing: box's right edge → pane's right edge, which
  // is the `- clientWidth / - clientHeight` arm of the target math.
  const target = await capturePage.evaluate(() => {
    const st = (window as unknown as {
      __seeState: {
        lastRectBounds: (k: 'rect') => { x: number; y: number; w: number; h: number } | null;
      };
    }).__seeState;
    const b = st.lastRectBounds('rect')!;
    const box = document.querySelector('.image-box') as HTMLDivElement;
    const img = document.getElementById('preview') as HTMLImageElement;
    const r = img.getBoundingClientRect();
    const br = box.getBoundingClientRect();
    const originX = r.left - (br.left + box.clientLeft) + box.scrollLeft;
    const originY = r.top - (br.top + box.clientTop) + box.scrollTop;
    return {
      left: originX + ((b.x + b.w) / 100) * r.width - box.clientWidth,
      top: originY + ((b.y + b.h) / 100) * r.height - box.clientHeight,
      maxX: box.scrollWidth - box.clientWidth,
      maxY: box.scrollHeight - box.clientHeight,
    };
  });
  const OFFSET = 20;
  expect(target.left + OFFSET).toBeLessThan(target.maxX);
  expect(target.top + OFFSET).toBeLessThan(target.maxY);
  await capturePage.evaluate((t) => {
    const box = document.querySelector('.image-box') as HTMLDivElement;
    box.scrollLeft = t.left;
    box.scrollTop = t.top;
  }, { left: target.left + OFFSET, top: target.top + OFFSET });

  const boxRect = await capturePage.locator('.image-box').boundingBox();
  if (!boxRect) throw new Error('.image-box has no bounding box');
  const mx = boxRect.x + boxRect.width / 2;
  const my = boxRect.y + boxRect.height / 2;
  await capturePage.mouse.move(mx, my);
  await capturePage.mouse.down({ button: 'middle' });
  await capturePage.mouse.move(mx + 14, my + 14);
  const snapped = await readScrollPos(capturePage);
  expectScrollNear(snapped.left, target.left, 'right-edge snap');
  expectScrollNear(snapped.top, target.top, 'bottom-edge snap');
  await capturePage.mouse.up({ button: 'middle' });

  await openerPage.close();
});

test('pan: an arrow-key nudge drops the snap and keeps the other axis\'s escape distance', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await dragRect(capturePage, { xPct: 0.3, yPct: 0.3 }, { xPct: 0.6, yPct: 0.6 });
  await applyZoomMode(capturePage, 8);

  const target = await readBoxSnapTarget(capturePage);
  const OFFSET = 20;
  await capturePage.evaluate((t) => {
    const box = document.querySelector('.image-box') as HTMLDivElement;
    box.scrollLeft = t.left;
    box.scrollTop = t.top;
  }, { left: target.left + OFFSET, top: target.top + OFFSET });

  const boxRect = await capturePage.locator('.image-box').boundingBox();
  if (!boxRect) throw new Error('.image-box has no bounding box');
  const mx = boxRect.x + boxRect.width / 2;
  const my = boxRect.y + boxRect.height / 2;
  await capturePage.mouse.move(mx, my);
  await capturePage.mouse.down({ button: 'middle' });

  // Snap both axes, leaving the drag's un-snapped position 6 px past
  // the target on each.
  await capturePage.mouse.move(mx + 14, my + 14);
  expectScrollNear((await readScrollPos(capturePage)).left, target.left, 'pre-nudge left');

  // A vertical nudge. It must not touch the horizontal axis's
  // accumulated escape distance — the regression this pins down is
  // re-seeding *both* axes from the (snapped) scroll, which would
  // silently reset the 6 px of X escape back to 0.
  await capturePage.keyboard.press('ArrowDown');
  const nudged = await readScrollPos(capturePage);

  // Now drag 3 px back the other way: X's un-snapped position is
  // 6 + 3 = 9 px out, past the 8 px radius, so the view follows the
  // pointer. With the escape distance reset it would have been only
  // 3 px out and still stuck on the snap.
  await capturePage.mouse.move(mx + 11, my + 14);
  const after = await readScrollPos(capturePage);
  expectScrollNear(after.left, target.left + 9, 'post-nudge left');
  // And the nudged axis stays exactly where the keyboard put it: the
  // nudge turns the snap off for the rest of the drag, so this move
  // (which has no vertical component) can't pull it back to flush.
  expectScrollNear(after.top, nudged.top, 'post-nudge top');
  expect(Math.abs(nudged.top - target.top)).toBeGreaterThan(1);

  await capturePage.mouse.up({ button: 'middle' });
  await openerPage.close();
});

test('zoom menu: the button toggles it and a click elsewhere closes it', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  const zoomBtn = capturePage.locator('#zoom');
  const menu = capturePage.locator('.zoom-menu');

  // Built lazily, so it doesn't exist at all until the first open.
  await expect(menu).toHaveCount(0);

  await zoomBtn.click();
  await expect(menu).toBeVisible();
  // The button still owns the toggle — the outside-click closer must
  // not swallow this press and leave the menu reopening.
  await zoomBtn.click();
  await expect(menu).toBeHidden();

  await zoomBtn.click();
  await expect(menu).toBeVisible();
  await capturePage.locator('#prompt-text').click();
  await expect(menu).toBeHidden();

  await zoomBtn.click();
  await expect(menu).toBeVisible();
  await capturePage.keyboard.press('Escape');
  await expect(menu).toBeHidden();

  await openerPage.close();
});

// ── Continuous wheel / pinch zoom ─────────────────────────────────
//
// `scale *= exp(-deltaPixels * k)`, with two constants: WHEEL_ZOOM_K
// (0.0025) for a real wheel and PINCH_ZOOM_K (0.02) for a trackpad
// pinch, told apart by whether a Ctrl/Cmd key is *physically* down.
// The pinch case can't be produced by `mouse.wheel` — Playwright has
// no pinch primitive and a real keypress would make it a wheel — so
// it's dispatched as the synthetic event Chrome itself sends.
const WHEEL_ZOOM_K = 0.0025;
const PINCH_ZOOM_K = 0.02;

async function dispatchSynthesizedPinch(
  page: Page,
  deltaY: number,
): Promise<void> {
  await page.evaluate((dy) => {
    const box = document.querySelector('.image-box')!;
    const r = box.getBoundingClientRect();
    box.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY: dy,
        deltaMode: 0,
        ctrlKey: true,      // Chrome sets this for pinch with no key down
        // Real coordinates matter: the handler ignores anything above
        // the main separator, and an unset clientY defaults to 0.
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, deltaY);
}

test('zoom: Ctrl+wheel scales continuously by exp(-deltaY · k)', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await applyZoomMode(capturePage, 1);

  const box = await capturePage.locator('.image-box').boundingBox();
  await capturePage.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);

  // One 100 px detent up = e^0.25 ≈ 1.284×, not a jump to the next
  // rung of the old 1 / 2 / 4 / 8 ladder.
  await capturePage.keyboard.down('Control');
  // `mouse.wheel` resolves after the event is dispatched and the
  // handler runs synchronously on dispatch, so the scale is settled by
  // the time the call returns — `expect.poll` only guards against a
  // slow round-trip, it isn't papering over an async zoom.
  await capturePage.mouse.wheel(0, -100);
  await expect
    .poll(() => readDisplayScale(capturePage))
    .toBeCloseTo(Math.exp(WHEEL_ZOOM_K * 100), 2);

  // A second detent multiplies again — the factor is scale-invariant.
  await capturePage.mouse.wheel(0, -100);
  await expect
    .poll(() => readDisplayScale(capturePage))
    .toBeCloseTo(Math.exp(WHEEL_ZOOM_K * 200), 2);

  // Reversing returns to where it started.
  await capturePage.mouse.wheel(0, 200);
  await expect.poll(() => readDisplayScale(capturePage)).toBeCloseTo(1, 2);
  await capturePage.keyboard.up('Control');

  await openerPage.close();
});

test('zoom: a synthesized pinch uses the larger pinch constant', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await applyZoomMode(capturePage, 1);

  // Ctrl reported by the event but no key held → pinch: 8× the wheel
  // sensitivity, so a 10 px delta moves the scale as much as an 80 px
  // wheel delta would.
  await dispatchSynthesizedPinch(capturePage, -10);
  expect(await readDisplayScale(capturePage)).toBeCloseTo(
    Math.exp(PINCH_ZOOM_K * 10),
    2,
  );

  // Same event with Ctrl genuinely held is a wheel, not a pinch — the
  // magnitude is identical, only the key state differs. A
  // high-resolution mouse wheel is exactly this case, and must not
  // get the 8× constant.
  await applyZoomMode(capturePage, 1);
  await capturePage.keyboard.down('Control');
  // A mousemove also re-syncs the physical-modifier flag, so this
  // covers the same path a real user's hand takes to the wheel.
  await capturePage.mouse.move(200, 200);
  await dispatchSynthesizedPinch(capturePage, -10);
  expect(await readDisplayScale(capturePage)).toBeCloseTo(
    Math.exp(WHEEL_ZOOM_K * 10),
    3,
  );
  await capturePage.keyboard.up('Control');

  await openerPage.close();
});

test('zoom: wheel leaves Fit from the scale Fit was rendering at', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await applyZoomMode(capturePage, 'fit');
  const fitScale = await readDisplayScale(capturePage);

  const box = await capturePage.locator('.image-box').boundingBox();
  await capturePage.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await capturePage.keyboard.down('Control');
  await capturePage.mouse.wheel(0, -100);
  await capturePage.keyboard.up('Control');

  // Continues from Fit's own scale rather than snapping to a nominal
  // level — the seam the old fit ↔ 1× skip logic existed to paper over.
  await expect
    .poll(() => readDisplayScale(capturePage))
    .toBeCloseTo(fitScale * Math.exp(WHEEL_ZOOM_K * 100), 2);

  await openerPage.close();
});

test('zoom: the menu checks a preset only when the scale is on it', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  const zoomBtn = capturePage.locator('#zoom');

  // Static label: zoom is continuous, so a readout would be an
  // arbitrary percentage churning on every wheel event.
  await expect(zoomBtn).toHaveText('Zoom…');
  await applyZoomMode(capturePage, 1.37);
  await expect(zoomBtn).toHaveText('Zoom…');

  // Off-preset → nothing checked; on a preset → that one.
  await zoomBtn.click();
  await expect(
    capturePage.locator('.zoom-menu-item[aria-checked="true"]'),
  ).toHaveCount(0);
  await capturePage.keyboard.press('Escape');

  await applyZoomMode(capturePage, 2);
  await zoomBtn.click();
  await expect(
    capturePage.locator('.zoom-menu-item[data-zoom="2"]'),
  ).toHaveAttribute('aria-checked', 'true');
  await capturePage.keyboard.press('Escape');

  // Clamped programmatically at both ends (the __seeState hook skips
  // the gesture floor, which is the Fit scale — see the zoom-out test).
  await applyZoomMode(capturePage, 99);
  await zoomBtn.click();
  await expect(
    capturePage.locator('.zoom-menu-item[data-zoom="8"]'),
  ).toHaveAttribute('aria-checked', 'true');
  await capturePage.keyboard.press('Escape');
  // ZOOM_MIN's only remaining job — gestures floor at Fit long before
  // reaching it, so this hook is the one path that still sees it.
  await applyZoomMode(capturePage, 0.001);
  expect(await readDisplayScale(capturePage)).toBeCloseTo(0.125, 3);

  await openerPage.close();
});

test('zoom: a zero-delta Ctrl+wheel leaves Fit mode intact', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await applyZoomMode(capturePage, 'fit');

  // Ctrl + horizontal two-finger scroll: deltaX only. Zoom factor is
  // exp(0) = 1, so nothing should change — and critically, Fit must
  // not quietly resolve to the equal number, because a frozen number
  // stops re-fitting on resize with no visible symptom at the time.
  await capturePage.evaluate(() => {
    const box = document.querySelector('.image-box')!;
    const r = box.getBoundingClientRect();
    box.dispatchEvent(
      new WheelEvent('wheel', {
        deltaX: -40,
        deltaY: 0,
        deltaMode: 0,
        ctrlKey: true,
        // Real coordinates, or `isInZoomRegion` rejects the event at
        // clientY 0 and the zero-delta path is never reached.
        clientX: r.left + r.width / 2,
        clientY: r.top + r.height / 2,
        bubbles: true,
        cancelable: true,
      }),
    );
  });

  // Still sticky: a viewport change re-fits rather than holding a size.
  const before = await readDisplayScale(capturePage);
  await capturePage.setViewportSize({ width: 700, height: 500 });
  await expect
    .poll(() => readDisplayScale(capturePage))
    .not.toBeCloseTo(before, 2);
  // Fit is still the armed mode, which the menu is now the only
  // surface for.
  await capturePage.locator('#zoom').click();
  await expect(
    capturePage.locator('.zoom-menu-item[data-zoom="fit"]'),
  ).toHaveAttribute('aria-checked', 'true');

  await openerPage.close();
});

test('zoom: Alt+± steps by a doubling', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await applyZoomMode(capturePage, 1);

  // KEY_ZOOM_FACTOR = 2, coarser than the wheel's ~1.28× detent on
  // purpose: a keypress is a discrete act, and needing three of them
  // to reach a useful zoom makes the shortcut feel broken.
  await capturePage.keyboard.press(`${ALT}+Equal`);
  await expect.poll(() => readDisplayScale(capturePage)).toBeCloseTo(2, 2);
  await capturePage.keyboard.press(`${ALT}+Equal`);
  await expect.poll(() => readDisplayScale(capturePage)).toBeCloseTo(4, 2);

  await capturePage.keyboard.press(`${ALT}+Minus`);
  await expect.poll(() => readDisplayScale(capturePage)).toBeCloseTo(2, 2);

  await openerPage.close();
});

test('zoom: zooming out stops at the Fit scale', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await applyZoomMode(capturePage, 'fit');
  const fitScale = await readDisplayScale(capturePage);

  const box = await capturePage.locator('.image-box').boundingBox();
  await capturePage.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await capturePage.keyboard.down('Control');
  // Far more zoom-out than the range allows. Shrinking below Fit isn't
  // useful and leaves bare pane where a Ctrl+wheel misses `.image-box`
  // and hits the browser's own page zoom instead.
  for (let i = 0; i < 12; i++) await capturePage.mouse.wheel(0, 200);
  await capturePage.keyboard.up('Control');

  await expect
    .poll(() => readDisplayScale(capturePage))
    .toBeCloseTo(fitScale, 2);

  // And Fit is still *armed*, not resolved to an equal number: the
  // gesture had nowhere to go, so it must not cost the sticky mode.
  await capturePage.locator('#zoom').click();
  await expect(
    capturePage.locator('.zoom-menu-item[data-zoom="fit"]'),
  ).toHaveAttribute('aria-checked', 'true');
  await capturePage.keyboard.press('Escape');

  // Same from above: zooming out until it fits re-arms Fit rather
  // than parking a number that merely equals it — otherwise the image
  // looks fitted but stops re-fitting on the next resize.
  await applyZoomMode(capturePage, 4);
  await capturePage.keyboard.down('Control');
  for (let i = 0; i < 12; i++) await capturePage.mouse.wheel(0, 200);
  await capturePage.keyboard.up('Control');
  await expect
    .poll(() => readDisplayScale(capturePage))
    .toBeCloseTo(fitScale, 2);
  await capturePage.locator('#zoom').click();
  await expect(
    capturePage.locator('.zoom-menu-item[data-zoom="fit"]'),
  ).toHaveAttribute('aria-checked', 'true');

  await openerPage.close();
});

test('zoom: the pixel under the cursor stays under the cursor', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await applyZoomMode(capturePage, 2);

  // Focal point off-center on both axes, so an anchor that silently
  // recentered (or ignored the `.image-wrap` margin) would show up.
  //
  // Measured off the *box*, not the image: at 2× the image is several
  // times wider than the pane, so a fraction of the image lands
  // outside the window, the wheel events never reach `.image-box`,
  // and the test passes without exercising anything.
  const boxRect = await capturePage.locator('.image-box').boundingBox();
  const focalX = boxRect!.x + boxRect!.width * 0.3;
  const focalY = boxRect!.y + boxRect!.height * 0.4;
  const imgBefore = await capturePage.locator('#preview').boundingBox();
  const fracBefore = {
    x: (focalX - imgBefore!.x) / imgBefore!.width,
    y: (focalY - imgBefore!.y) / imgBefore!.height,
  };
  // Guard the guard: the focal must actually be over the image, or
  // the zoom path skips re-anchoring entirely.
  expect(fracBefore.x).toBeGreaterThan(0);
  expect(fracBefore.x).toBeLessThan(1);
  expect(fracBefore.y).toBeGreaterThan(0);
  expect(fracBefore.y).toBeLessThan(1);
  await capturePage.mouse.move(focalX, focalY);

  // A whole gesture's worth of events, not one step: each event
  // re-anchors from where the last one landed, so any per-event error
  // compounds across the gesture — that's what made the old
  // margin-ignoring math visibly crawl.
  await capturePage.keyboard.down('Control');
  for (let i = 0; i < 10; i++) await capturePage.mouse.wheel(0, -30);
  await capturePage.keyboard.up('Control');

  const imgAfter = await capturePage.locator('#preview').boundingBox();
  const fracAfter = {
    x: (focalX - imgAfter!.x) / imgAfter!.width,
    y: (focalY - imgAfter!.y) / imgAfter!.height,
  };
  // Same image fraction under the cursor, within a pixel's worth.
  expect(Math.abs(fracAfter.x - fracBefore.x) * imgAfter!.width)
    .toBeLessThan(2);
  expect(Math.abs(fracAfter.y - fracBefore.y) * imgAfter!.height)
    .toBeLessThan(2);

  await openerPage.close();
});

test('zoom: Ctrl+wheel below the separator zooms the image, above it passes through', async ({
  extensionContext,
  fixtureServer,
  getServiceWorker,
}) => {
  const { openerPage, capturePage } = await openDetailsFlow(
    extensionContext,
    fixtureServer,
    getServiceWorker,
  );
  await waitForImageLoaded(capturePage);
  await applyZoomMode(capturePage, 1);

  // Over the tool palette: below the separator but nowhere near
  // `.image-box`. Before this, the event reached the browser and
  // page-zoomed the capture page itself.
  const palette = await capturePage.locator('.highlight-controls').boundingBox();
  await capturePage.mouse.move(
    palette!.x + palette!.width / 2,
    palette!.y + palette!.height / 2,
  );
  await capturePage.keyboard.down('Control');
  await capturePage.mouse.wheel(0, -100);
  await capturePage.keyboard.up('Control');
  await expect
    .poll(() => readDisplayScale(capturePage))
    .toBeCloseTo(Math.exp(WHEEL_ZOOM_K * 100), 2);

  // Above the separator is ordinary page content — the browser's own
  // zoom is a reasonable ask there, so the event is left alone.
  const scaleBefore = await readDisplayScale(capturePage);
  const prevented = await capturePage.evaluate(() => {
    const hr = document.querySelector('hr[data-capture-main]')!;
    const y = hr.getBoundingClientRect().top - 20;
    const ev = new WheelEvent('wheel', {
      deltaY: -100, deltaMode: 0, ctrlKey: true,
      clientX: 100, clientY: y,
      bubbles: true, cancelable: true,
    });
    window.dispatchEvent(ev);
    return ev.defaultPrevented;
  });
  expect(prevented).toBe(false);
  expect(await readDisplayScale(capturePage)).toBeCloseTo(scaleBefore, 4);

  await openerPage.close();
});
