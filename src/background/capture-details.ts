import {
  captureBothToMemoryWithTab,
  recordDetailedCapture,
  selectionFilenamesFor,
} from '../capture.js';
import type { GestureTab } from '../capture/target-tab.js';
import {
  noSelectionContentMessage,
  SELECTION_EXTENSIONS,
  type CaptureRecord,
  type EditableArtifactKind,
  type InMemoryCapture,
  type SelectionFormat,
} from '../capture/types.js';
import {
  downloadHtml,
  downloadScreenshot,
  downloadSelection,
  isLogFileName,
  joinCapturePath,
  pathToFileUrl,
  peekCaptureDirectory,
  waitForDownloadComplete,
} from '../capture/downloads.js';
import { compactTimestamp, serializeRecord } from '../capture/log-store.js';
import {
  type MaybePackedText,
  isBlankText,
  isEmptyText,
  isPackedText,
  originalByteLength,
  packText,
  storedLength,
  unpackText,
  utf8ByteLength,
} from '../capture/packed-text.js';
import {
  captureImageToMemory,
  fetchImageInSW,
  imageExtensionFor,
} from '../capture/image-source.js';
import {
  getCaptureDetailsDefaults,
  type CaptureDetailsDefaults,
} from './capture-page-defaults.js';
import {
  checkSessionStorageRoom,
  formatBytes,
  formatQuotaError,
  type QuotaBreakdownPart,
} from './session-quota.js';
import {
  type CapturePageUiState,
  type LastCaptureRecord,
  clearLastCapture,
  clearLastCaptureForQuota,
  getLastCapture,
  promoteSessionToLastCapture,
} from './last-capture.js';
import {
  type AnnotationTransfer,
  type AnnotationTransferSource,
  getTransferableAnnotations,
  isUsableAnnotationTransfer,
  setAnnotationClipboard,
} from './annotation-clipboard.js';
import { tabPlacement, createTabWithPlacement } from './open-tab.js';

/**
 * Hard cap on what one capture's HTML may cost in
 * `chrome.storage.session`. Heavy SPAs frequently inline
 * 5–15 MB of CSS / fonts / base64 assets into the page HTML, which
 * can blow the 10 MiB session budget on a single capture before the
 * screenshot even adds its share — and there's no fix at the user
 * end other than "capture a different page." Refusing the HTML
 * up-front lets the rest of the capture (image, URL, prompt,
 * selection) still go through, with the Save HTML row greyed-out
 * and explained.
 *
 * Measured on the *stored* form — after `packText` has had its go —
 * using the same `JSON.stringify(...).length` accounting
 * `getBytesInUse` uses. That's the number that actually competes
 * for the budget, so it's the number worth capping. HTML gzips
 * around 4:1 and base64 gives a third of that back, so at this cap
 * a typical page can be ~3× larger than the raw figure suggests.
 *
 * 4 MiB is deliberately a large slice of the 10 MiB budget: the
 * Capture page is the one flow where holding the whole snapshot is
 * the point, and the pre-flight quota check still refuses anything
 * that genuinely won't fit alongside the screenshot. Flows that
 * need a *second* copy (an Ask, which stages its own attachment
 * record) will hit that check rather than this cap.
 */
const HTML_STORED_CAP_BYTES_DEFAULT = 4 * 1024 * 1024;
let htmlStoredCapBytes = HTML_STORED_CAP_BYTES_DEFAULT;

/**
 * Cap on the stored cost of one capture's selection — the three
 * formats (html / text / markdown) summed, since they're three
 * renderings of the same selection and the UI carries one error per
 * row. Over the cap, all three are dropped together and
 * `selectionError` explains it.
 *
 * Lower than the HTML cap: a selection is a deliberate slice of a
 * page rather than the whole thing, so 2 MiB stored (roughly 6 MB of
 * selected text) is already far past anything intentional, and
 * leaving the difference to HTML is the better split of a shared
 * 10 MiB budget.
 */
const SELECTION_STORED_CAP_BYTES_DEFAULT = 2 * 1024 * 1024;
let selectionStoredCapBytes = SELECTION_STORED_CAP_BYTES_DEFAULT;

/**
 * Secondary cap on *raw* text, checked before we spend time
 * compressing. Not a storage guard — the stored caps above are that
 * — but a "don't even try" bound: a body this size would take
 * seconds to gzip, wedge the Edit dialog's syntax highlighter solid,
 * and produce a `data:` URL beyond what `chrome.downloads` will
 * accept. Set far above anything a user would plausibly want, so in
 * practice only the stored caps ever fire.
 */
const RAW_CAP_BYTES_DEFAULT = 24 * 1024 * 1024;
let rawCapBytes = RAW_CAP_BYTES_DEFAULT;

/** Test-only setter (mirrors `_setLargeScreenshotThresholdForTest`).
 *  Pass `null` to restore the production default. Exposed on
 *  `self.SeeWhatISee`. */
export function _setHtmlSizeCapForTest(bytes: number | null): void {
  htmlStoredCapBytes = bytes === null ? HTML_STORED_CAP_BYTES_DEFAULT : bytes;
}

/** Test-only setter for the selection-bundle cap. See
 *  `_setHtmlSizeCapForTest`. */
export function _setSelectionSizeCapForTest(bytes: number | null): void {
  selectionStoredCapBytes =
    bytes === null ? SELECTION_STORED_CAP_BYTES_DEFAULT : bytes;
}

/** Test-only setter for the raw-size cap, which applies to every
 *  text artifact. See `_setHtmlSizeCapForTest`. */
export function _setRawCapForTest(bytes: number | null): void {
  rawCapBytes = bytes === null ? RAW_CAP_BYTES_DEFAULT : bytes;
}

/**
 * Second line appended to "too large for Capture page" rejections
 * (over-cap HTML, quota-busting captures). The Capture page parks its
 * payload in the size-limited `chrome.storage.session`, but the
 * context-menu Save actions stream each artifact straight to disk
 * without that cap — so a payload that's too big for the page can
 * still be saved directly. Point the user at that escape hatch.
 *
 * "Save" is quoted because this string surfaces in two places: a
 * native `title` tooltip (plain text — the quotes are the only
 * emphasis available there) and the Capture-page "failed" pane (where
 * `renderCaptureFailedMessage` swaps the quoted word for an italic
 * `<em>Save</em>`). Keep the quotes so both surfaces stay in sync.
 */
const CAPTURE_DIRECTLY_HINT =
  "Content can still be captured directly using 'Save' actions (on the extension's context menu).";

/**
 * User-facing "HTML over the cap" line, shared by the capture-open
 * path (`packCaptureHtml`) and the `updateArtifact` edit-save guard
 * so the wording stays in lock-step.
 *
 * Invariant: the reader must be able to see why this was refused.
 * So whichever figure was actually compared against `limitBytes` is
 * always on the line — as `headBytes` when there's only one number,
 * or as the `storedBytes` "compressed" clause when quoting the raw
 * size alone would look absurd (9 MB next to a 4 MB limit).
 *
 * Getting this wrong produces *"Content too large: 4 MB (limit
 * 4 MB)"* — a raw size that rounds under a cap the stored size
 * cleared. See `packTextForStorage` for which figure goes where.
 */
function textTooLargeMessage(
  headBytes: number,
  limitBytes: number,
  storedBytes?: number,
): string {
  const head = `Content too large for Capture page: ${formatBytes(headBytes)}`;
  const limit = `limit ${formatBytes(limitBytes)}`;
  if (storedBytes === undefined) return `${head} (${limit}).`;
  return `${head} (${formatBytes(storedBytes)} compressed; ${limit}).`;
}

/**
 * Compress a fresh text body for storage, or reject it as too large.
 * Returns the value to store, or an `error` message. Shared by the
 * HTML and selection paths — only `storedCap` differs.
 *
 * Two gates, cheapest first:
 *   - raw size against `rawCapBytes`, before paying for a gzip
 *     of something we're going to refuse anyway;
 *   - stored size (post-`packText`) against `storedCap` — the figure
 *     that actually competes for the session budget.
 *
 * `value` comes back even on the error branch so a bundle caller can
 * report the sum of what it measured; single-artifact callers ignore
 * it. `error` being set is the only signal that matters.
 */
async function packTextForStorage(
  text: string,
  storedCap: number,
): Promise<{
  value: MaybePackedText;
  storedBytes: number;
  rawBytes: number;
  error?: string;
}> {
  const rawBytes = utf8ByteLength(text);
  if (rawBytes > rawCapBytes) {
    return {
      value: '',
      storedBytes: 0,
      rawBytes,
      error: textTooLargeMessage(rawBytes, rawCapBytes),
    };
  }
  const value = await packText(text, rawBytes);
  const storedBytes = storedLength(value);
  if (storedBytes > storedCap) {
    // Which figures to print. `rawBytes` (source UTF-8) and
    // `storedBytes` (JSON-stringified stored cost) are different
    // measures, and only the latter was compared against the cap.
    //
    // Compression is a real win here → lead with the raw size the
    // user recognizes and let the clause carry the measured one.
    // "18 MB (5.2 MB compressed; limit 4 MB)" explains itself.
    //
    // Otherwise lead with the measured figure. Leading with raw
    // would print "4 MB (limit 4 MB)" for a body whose JSON form —
    // HTML is dense with attribute quotes, each costing an escape —
    // crept a percent or two over a cap the raw size rounds under.
    //
    // The guard is `storedBytes < rawBytes`, not `isPackedText`
    // alone: `packText` compares stored-against-stored, so an
    // escape-inflated body can pack as a genuine saving while still
    // stringifying larger than its own source. That case reads as
    // "110 KB (112 KB compressed)" and looks broken, so it takes
    // the single-figure branch too.
    const packedWins = isPackedText(value) && storedBytes < rawBytes;
    return {
      value,
      storedBytes,
      rawBytes,
      error: packedWins
        ? textTooLargeMessage(rawBytes, storedCap, storedBytes)
        : textTooLargeMessage(storedBytes, storedCap),
    };
  }
  return { value, storedBytes, rawBytes };
}

/**
 * Pack an `InMemoryCapture`'s text artifacts for storage in place,
 * dropping any that are over a cap and setting the matching
 * `htmlError` / `selectionError` to the user-facing "Content too
 * large for Capture page: …" message plus the capture-directly hint.
 *
 * HTML and the selection bundle are capped independently, so one can
 * be dropped while the other rides through — the Capture page shows
 * an error icon on whichever rows are affected.
 *
 * Mutates `capture`. Idempotent: a re-run sees either already-packed
 * bodies (skipped — only plain strings need packing) or the
 * dropped-plus-error rejection state.
 *
 * Called from `openCapturePageWithSession`, the one storage boundary
 * that takes an `InMemoryCapture` carrying scraped text. (The upload
 * session builds its own capture with `html: ''` and no selection —
 * there's no page to scrape — so it has nothing to pack.) The
 * `updateArtifact` handler runs `packTextForStorage` itself against
 * the incoming edit value before mutating.
 */
async function packCaptureText(capture: InMemoryCapture): Promise<void> {
  await packCaptureHtml(capture);
  await packCaptureSelections(capture);
}

/** The HTML half of `packCaptureText` — pack it, or drop it and set
 *  `htmlError`. Capped independently of the selection bundle. */
async function packCaptureHtml(capture: InMemoryCapture): Promise<void> {
  if (typeof capture.html !== 'string' || capture.html === '') return;
  const result = await packTextForStorage(capture.html, htmlStoredCapBytes);
  if (result.error !== undefined) {
    capture.html = '';
    capture.htmlError = `${result.error}\n${CAPTURE_DIRECTLY_HINT}`;
    return;
  }
  capture.html = result.value;
}

/**
 * Pack the three selection formats as one bundle.
 *
 * Capped on the sum rather than per format: they're three renderings
 * of the same selection, the Save-selection rows share a single
 * error icon, and a per-format cap could leave the user with (say)
 * markdown but not text — a confusing partial state for something
 * they think of as one artifact. So it's all three or none, and the
 * message quotes bundle totals.
 */
async function packCaptureSelections(capture: InMemoryCapture): Promise<void> {
  const sel = capture.selections;
  if (!sel) return;
  const formats: SelectionFormat[] = ['html', 'text', 'markdown'];
  if (formats.every((f) => typeof sel[f] !== 'string')) return;

  const packed = {} as Record<SelectionFormat, MaybePackedText>;
  let storedTotal = 0;
  let rawTotal = 0;
  let anyPacked = false;
  let hardError: string | undefined;
  for (const f of formats) {
    const body = sel[f];
    // Already-packed on a re-run: keep it and charge what it costs.
    if (typeof body !== 'string') {
      packed[f] = body;
      storedTotal += storedLength(body);
      rawTotal += originalByteLength(body);
      if (isPackedText(body)) anyPacked = true;
      continue;
    }
    // No per-format stored cap — `Infinity` — because the budget
    // being enforced is the bundle's, checked once on the sum below.
    // A per-format cap here would refuse a format for a budget the
    // bundle still fits, and its verdict would have to be discarded
    // anyway. That leaves the raw gate as the only thing that can
    // error, so any error is a hard one.
    const r = await packTextForStorage(body, Infinity);
    if (r.error !== undefined) {
      hardError = r.error;
      break;
    }
    packed[f] = r.value;
    storedTotal += r.storedBytes;
    rawTotal += r.rawBytes;
    if (isPackedText(r.value)) anyPacked = true;
  }

  const overBundle = hardError === undefined && storedTotal > selectionStoredCapBytes;
  if (hardError !== undefined || overBundle) {
    const message = hardError ?? (
      // Same raw-vs-stored reasoning as the HTML path, applied to
      // the bundle totals.
      anyPacked && storedTotal < rawTotal
        ? textTooLargeMessage(rawTotal, selectionStoredCapBytes, storedTotal)
        : textTooLargeMessage(storedTotal, selectionStoredCapBytes)
    );
    delete capture.selections;
    capture.selectionError = `${message}\n${CAPTURE_DIRECTLY_HINT}`;
    return;
  }
  capture.selections = packed;
}

/**
 * Per-artifact size split of an `InMemoryCapture` for the quota
 * error message. Uses `JSON.stringify(value).length` (the same
 * accounting `getBytesInUse` uses), and only includes artifacts that
 * are present and non-empty — a screenshot-only upload then reads
 * as "5 MB image" rather than "5 MB image + 0 B HTML + 0 B selection".
 *
 * Text parts that were gzipped are labelled "compressed HTML" /
 * "compressed selection", so the figure isn't read as a source size
 * and silently compared against the size pill, which reports the
 * uncompressed body. The image is never compressed here (the JPEG
 * recompress at capture time already handled it), so it stays plain.
 *
 * The sum may not equal the session's grand total — the wrapper
 * structure (`DetailsSession` keys, `bases`, …) also costs bytes —
 * so `formatQuotaError` shows the authoritative `needBytes` total
 * alongside the parts.
 */
function captureBreakdown(capture: InMemoryCapture): QuotaBreakdownPart[] {
  const parts: QuotaBreakdownPart[] = [];
  if (capture.screenshotDataUrl) {
    parts.push({
      label: 'image',
      bytes: JSON.stringify(capture.screenshotDataUrl).length,
    });
  }
  if (!isEmptyText(capture.html)) {
    // `storedLength`, so a packed body is charged what it actually
    // costs rather than what it would have cost plain — otherwise
    // the breakdown wouldn't add up to the total it sits beside.
    parts.push({
      label: isPackedText(capture.html) ? 'compressed HTML' : 'HTML',
      bytes: storedLength(capture.html),
    });
  }
  // `selections` is undefined when no selection was captured. Even
  // when present, all three bodies can be empty strings (e.g. a
  // future caller that pre-fills the shape) — guard against that so
  // we don't report a `40 B selection` line for nothing.
  const sel = capture.selections;
  if (sel && !(isEmptyText(sel.html) && isEmptyText(sel.text) && isEmptyText(sel.markdown))) {
    const anyPacked = isPackedText(sel.html) || isPackedText(sel.text)
      || isPackedText(sel.markdown);
    parts.push({
      label: anyPacked ? 'compressed selection' : 'selection',
      bytes: JSON.stringify(sel).length,
    });
  }
  return parts;
}

/**
 * Synthetic Capture-page defaults for the image-context flow. The
 * user's stored defaults are kept untouched (they're a global
 * preference for the toolbar / hotkey path); this object is what
 * gets shipped on the wire when the session was opened by the
 * image right-click. Rules:
 *
 *   - Save Screenshot: always true. The screenshot *is* the image
 *     the user just right-clicked.
 *   - Save HTML: always false. Page HTML wasn't even scraped — the
 *     Save HTML row will also be quiet-disabled by `htmlUnavailable`.
 *   - Save Selection: true. If a selection is present, it's likely
 *     a caption / context for the image — easy path is "save the
 *     image plus its caption together." When no selection exists
 *     the page leaves the master row disabled and the checkbox state
 *     never shows.
 *   - Selection format: inherited from the user's stored default
 *     (or fall back to whichever has content) so a Markdown-loving
 *     user doesn't get HTML for image-context selections either.
 *   - `defaultButton` / `promptEnter`: inherited from the user's
 *     stored defaults — image-flow shouldn't change which button
 *     is highlighted or how Enter behaves in the prompt.
 */
function imageFlowDefaults(user: CaptureDetailsDefaults): CaptureDetailsDefaults {
  return {
    withoutSelection: { screenshot: true, html: false },
    withSelection: {
      screenshot: true,
      html: false,
      selection: true,
      format: user.withSelection.format,
    },
    defaultButton: user.defaultButton,
    promptEnter: user.promptEnter,
  };
}

// "Capture page" flow. We grab both the screenshot and
// the HTML up-front (so the user can decide which to save without
// worrying that the page will have changed in the meantime) and
// stash them under a per-tab key in chrome.storage.session.
// The capture.html extension page fetches its data by sending a
// runtime message; we match sender.tab.id to the stored key.
//
// Storage lives in `session` rather than a module-level Map because
// the MV3 service worker can be torn down between the menu click
// and the user clicking Capture on the page — session storage is
// in-memory but survives SW idle-out.
//
// We wrap the InMemoryCapture so we can also remember the opener
// tab id for re-focusing on close. Re-reading
// `chrome.tabs.get(detailsTabId).openerTabId` later isn't reliable —
// `Tab.openerTabId` is one of the fields Chrome strips when the
// extension lacks the `tabs` permission, and `<all_urls>` host
// permission doesn't cover our own `chrome-extension://` details
// tab. Stashing it at create time sidesteps the gap.
const DETAILS_STORAGE_PREFIX = 'captureDetails_';

export interface DetailsSession {
  capture: InMemoryCapture;
  // Tab id of the page the user captured from, so we can re-focus
  // it when the Capture page tab closes. Optional: the active-tab
  // lookup can in principle return no id (chrome:// pages, races).
  openerTabId?: number;
  // Per-artifact download tracking.
  //
  // The page's Copy-filename buttons materialize the file on demand
  // so the clipboard always carries a real on-disk path. Subsequent
  // clicks (and the eventual Capture click) reuse the cached path
  // unless something has invalidated it:
  //   - `screenshot.editVersion` is the page's monotonically
  //     incrementing edit counter at download time. A change in
  //     edit count means the user drew / undid / cleared a
  //     highlight, so the next request re-downloads with the new
  //     baked-in PNG.
  //   - HTML / selection invalidate only when the user saves an edit
  //     in the corresponding Edit dialog — handled by the generic
  //     `updateArtifact` message (see `applyArtifactEdit`).
  downloads?: {
    screenshot?: { downloadId: number; editVersion: number; path: string };
    html?: { downloadId: number; path: string };
    // Selection follows the same cache + invalidation policy as
    // `html`: unconditional until the user saves an edit via the
    // Edit selection dialog, which fires `updateArtifact` and drops
    // this entry so the next Copy / Capture re-materializes the
    // edited body under the same pinned `selectionFilenames[fmt]`.
    // Keyed per format because the Capture page exposes independent
    // Copy + Edit controls for each of HTML / text / markdown and
    // any of them can have a file materialized.
    selections?: Partial<Record<SelectionFormat, { downloadId: number; path: string }>>;
  };
  /**
   * Sticky per-artifact "was edited" flags. Set by the
   * `updateArtifact` handler when the user saves in the
   * corresponding dialog, and forwarded to `recordDetailedCapture`
   * at save time so the log record's `contents` / `selection`
   * artifact object carries `isEdited: true`. Never cleared within
   * a session — once the body is the user's edit, it stays the
   * user's edit for any later save.
   *
   * `selectionEdited` is per-format so the Edit-markdown dialog
   * doesn't mark the HTML version as edited (or vice versa); the
   * save path reads only the flag for whichever format is being
   * written.
   */
  htmlEdited?: boolean;
  selectionEdited?: Partial<Record<SelectionFormat, boolean>>;
  /**
   * Per-artifact monotonic edit counters bumped by `applyArtifactEdit`
   * each time the user commits an edit in the corresponding dialog.
   * Used by the multi-capture filename strategy: each
   * `recordDetailedCapture` snapshots the current revision into
   * `saved.<artifact>.revision`, and the next save compares the
   * snapshot to the latest counter to decide whether to reuse the
   * locked filename or bump a `-N` suffix.
   *
   * Screenshot edits are tracked on the page side via the
   * `editVersion` integer the page passes through `ensureDownloaded`
   * / `saveDetails`, so there's no entry here for it — the same
   * counter plays the role for the bump logic.
   */
  revisions?: {
    html?: number;
    selection?: Partial<Record<SelectionFormat, number>>;
  };
  /**
   * Filenames + revisions snapshotted after a successful
   * `recordDetailedCapture`. Each entry says "this artifact was
   * written to disk under this name and that's now referenced by a
   * log.json record — treat the file as immutable." The next save
   * checks both fields:
   *   - same revision → reuse the locked filename (no re-download;
   *     the on-disk file is what the new log record points at too,
   *     so the user can drop multiple prompts referencing the same
   *     screenshot/HTML/selection without proliferating files).
   *   - different revision → user edited in between; bump a `-N`
   *     suffix on the saved filename, write a fresh file under the
   *     new name, and the new log record references the new name.
   *     The previous file stays on disk untouched.
   *
   * Per-artifact, only set if that artifact was actually included in
   * the previous Capture. Never cleared mid-session — once a file
   * is locked, it stays locked for the rest of this Capture-page
   * session even if the user toggles its checkbox off and on.
   */
  saved?: {
    screenshot?: { bumpIndex: number; revision: number };
    html?: { bumpIndex: number; revision: number };
    selections?: Partial<Record<SelectionFormat, { bumpIndex: number; revision: number }>>;
  };
  /**
   * Original (un-bumped) artifact filenames pinned at session
   * creation. The multi-capture bump strategy reads these to
   * produce stable `<base-stem>-N.<ext>` names — since
   * `capture.<x>Filename` gets mutated to the *current* desired
   * filename on each bump, parsing it for the trailing `-N` is
   * unreliable (the timestamp's millisecond suffix already looks
   * like a counter). `bumpedFilename(bases.<x>, bumpIndex)` is the
   * authoritative computation.
   */
  bases?: {
    screenshot?: string;
    contents?: string;
    selections?: Partial<Record<SelectionFormat, string>>;
  };
  /**
   * Artifacts this session started out pointing at, for a session the
   * History page reopened from an existing record: the file already on
   * disk, plus the revision the session loaded it at.
   *
   * While the revision still matches, saves write that same file and
   * the new record references it — a reopen that changes nothing adds
   * a log row without duplicating bytes. The first edit moves the
   * revision (both counters are monotonic, so it never moves back) and
   * saves switch to `bases.<x>`, which the reopen pinned to the new
   * capture's own timestamp. That is what keeps two independent
   * reopens of one record from writing the same file.
   */
  reopened?: {
    screenshot?: { filename: string; revision: number };
    contents?: { filename: string; revision: number };
    selections?: Partial<Record<SelectionFormat, { filename: string; revision: number }>>;
  };
  /**
   * `serializeRecord` of the `log.json` record this session's most
   * recent save wrote — the identity key the History page uses to
   * find the row that a *Restore last capture* would re-open.
   *
   * Why a stored key rather than matching fields at display time:
   * nothing else on a record identifies it. `timestamp` explicitly
   * doesn't (one session pins one stamp and writes a record per
   * save — see `CaptureRecord.timestamp`), and reconstructing the
   * saved filenames from `bases` + `saved` would duplicate the bump
   * logic in a second place. The serialized record is the same
   * canonical key `dedupeRecords` already keys on, so a row and the
   * session that wrote it compare equal by construction.
   *
   * Absent until the first save, which is the point: a capture the
   * user closed without ever saving has no log row, so it must not
   * light up a Restore button on someone else's.
   *
   * Carried across a Restore (it isn't on
   * `LAST_CAPTURE_EXCLUDED_KEYS`): the restored session describes
   * the same capture, so it should keep pointing at the same row
   * until it saves again.
   */
  logKey?: string;
  /**
   * Last-known page-side UI state, pushed by the Capture page via
   * the `pushUiState` message. Promoted to the `lastCapture`
   * session-storage slot on every Capture-page close path so a
   * subsequent Restore-last-capture click can rehydrate the page
   * with the same prompt / save-checkbox / drawing state.
   *
   * Optional because the page only starts pushing after
   * `loadData()` resolves; closes that race ahead of the first
   * push (e.g. user opens then immediately closes the tab) just
   * promote the bare `capture` half with no UI to restore.
   */
  uiState?: CapturePageUiState;
}

export function detailsStorageKey(tabId: number): string {
  return `${DETAILS_STORAGE_PREFIX}${tabId}`;
}

/**
 * Splice a `-N` index into a filename's stem (between the
 * basename and the extension). `bumpIndex === 0` returns the
 * unmodified base — that's the "first save, no bump yet" case.
 *
 *   `bumpedFilename('selection.md', 0)`              → 'selection.md'
 *   `bumpedFilename('selection-2026-04.md', 1)`      → 'selection-2026-04-1.md'
 *   `bumpedFilename('contents-20260503-080215-130.html', 2)`
 *                                                    → 'contents-20260503-080215-130-2.html'
 *
 * Always splices from the original base — never tries to parse a
 * trailing `-N` out of an already-bumped name. That would be
 * ambiguous against the millisecond suffix in our timestamp format
 * (`YYYYMMDD-HHMMSS-MMM`).
 */
function bumpedFilename(base: string, bumpIndex: number): string {
  if (bumpIndex === 0) return base;
  const lastDot = base.lastIndexOf('.');
  const stem = lastDot < 0 ? base : base.slice(0, lastDot);
  const ext = lastDot < 0 ? '' : base.slice(lastDot);
  return `${stem}-${bumpIndex}${ext}`;
}

/**
 * Compute the filename a save / copy of this artifact should land
 * at right now. The bump rule:
 *
 *   - No `saved` entry yet → first save. Use the base filename
 *     pinned at capture time.
 *   - `saved.revision` matches the artifact's current revision →
 *     unchanged since the lock; reuse the previously-locked
 *     filename (`bumpedFilename(base, saved.bumpIndex)`) so multiple
 *     captures referencing the same body all point at the same
 *     on-disk file.
 *   - `saved.revision` differs → user edited between saves; bump
 *     `bumpIndex + 1` so the previous file stays immutable on disk.
 */
function nextSaveFilename(
  base: string,
  saved: { bumpIndex: number; revision: number } | undefined,
  currentRevision: number,
  reopened?: { filename: string; revision: number },
): string {
  // A reopened artifact nobody has touched still names the file it was
  // loaded from, whatever else this session has done.
  if (reopened && reopened.revision === currentRevision) return reopened.filename;
  if (!saved) return base;
  return bumpedFilename(base, nextBumpIndex(saved, currentRevision));
}

/**
 * Pick the bumpIndex the next save / lock should use given the
 * previous lock and the artifact's current revision. Same revision
 * → reuse (no edit since the last save); diverged → +1 (user
 * edited; need a fresh `-N` filename so the previous one stays
 * immutable). Pulled out because the saveDetails post-save block
 * applies the same rule to all three artifact kinds.
 */
function nextBumpIndex(
  prev: { bumpIndex: number; revision: number } | undefined,
  currentRevision: number,
): number {
  if (!prev) return 0;
  return prev.revision === currentRevision ? prev.bumpIndex : prev.bumpIndex + 1;
}

/**
 * Pick the filename extension that matches a `data:` URL's MIME
 * prefix, narrowed to the two formats the Capture-page bake can
 * emit: JPEG (when the source was JPEG) or PNG (everything else).
 * Used by the screenshot-override path to keep the on-disk
 * filename's extension in sync with the bytes the page just baked.
 *
 * The parser is intentionally tolerant of the two encodings
 * `canvas.toDataURL` actually produces (`data:image/jpeg;base64,…`
 * and `data:image/png;base64,…`); other MIMEs fall back to `.png`
 * since the page side never writes them.
 */
function extFromDataUrl(dataUrl: string): 'png' | 'jpg' {
  // No `i` flag — `canvas.toDataURL` always emits lowercase MIME.
  return /^data:image\/jpeg[;,]/.test(dataUrl) ? 'jpg' : 'png';
}

export async function startCaptureWithDetails(
  delayMs = 0,
  gestureTab?: GestureTab,
): Promise<void> {
  // Capture both artifacts *before* opening the new tab so we
  // snapshot the user's current page (not the empty capture.html
  // tab). The target is resolved after the optional delay, so
  // delayed details captures follow focus / hover state the same way
  // delayed screenshots do.
  //
  // We reuse the tab that capture resolved (rather than re-querying)
  // to place the Capture page: it's the tab the screenshot actually
  // came from, so the new tab always lands in the window the user is
  // looking at.
  const { capture, tab } = await captureBothToMemoryWithTab(delayMs, gestureTab);
  await openCapturePageWithSession(capture, tab);
}

/**
 * Image-context-menu sibling of `startCaptureWithDetails`. Builds an
 * `InMemoryCapture` whose screenshot is the right-clicked image
 * (instead of `captureVisibleTab`) and opens the Capture page
 * positioned next to the source tab — same flow downstream, no
 * image-aware branches in the page itself.
 */
export async function startCaptureWithDetailsFromImage(
  tab: chrome.tabs.Tab,
  srcUrl: string,
): Promise<void> {
  const data = await captureImageToMemory(tab, srcUrl);
  await openCapturePageWithSession(data, tab);
}

/**
 * Re-open a Capture page tab seeded from the saved `lastCapture`
 * record. Wired to the More-submenu "Restore last capture" entry and
 * to the History page's per-row Restore button.
 *
 * Returns `false` when the slot was empty and nothing was opened.
 * Both callers keep a stale view of the slot — the menu entry's
 * `enabled` state and the History button's presence are both refreshed
 * asynchronously — so "nothing to restore" is a reachable outcome, not
 * just a defensive check. The History path needs to tell it apart from
 * success: its button stays disabled after a successful restore
 * (the slot is consumed, and the button is about to disappear), so
 * treating an empty slot as success would leave a dead button on a row
 * with nothing behind it. The menu caller has no such state and
 * ignores the result.
 *
 * Drops the `lastCapture` slot eagerly inside
 * `openCapturePageWithSession` (the same quota-relief clear every
 * fresh capture does) so the restored session doesn't end up
 * holding the same large bytes in two slots at once. If the user
 * closes the restored tab without saving, the new session gets
 * re-promoted to `lastCapture` from scratch.
 */
export async function restoreLastCapture(
  opener: chrome.tabs.Tab | undefined,
): Promise<boolean> {
  const record = await getLastCapture();
  if (!record) return false;
  // Pass the whole record minus `capture` (already the `data` arg)
  // straight through — `openCapturePageWithSession` spreads it into
  // the new session, so any field that was carried by promote rides
  // back out of restore automatically.
  const { capture, ...restored } = record;
  await openCapturePageWithSession(capture, opener, restored);
  return true;
}

/**
 * Re-open an existing `log.json` record in a Capture page.
 *
 * The sibling of *Restore last capture*, for every row that isn't the
 * restorable one. Restore replays a live session — its undo stack, its
 * unbaked edits, its unsaved prompt. There is no such session here:
 * all that survives on disk is what the capture *saved*, so the
 * screenshot arrives with its highlights, redactions and crop already
 * part of the pixels. The reopened page can draw more on top, but it
 * cannot take those apart, and Reset goes back to the loaded image
 * rather than to a blank one (it restores `screenshotDataUrl`, which
 * is what was loaded).
 *
 * Deliberately a **new capture**, not an edit of the old one:
 *
 * - It gets its own `timestamp`, read off the clock like any capture.
 *   Carrying the original's would put records in `log.json` wildly out
 *   of order, and — since the stamp is what a record is addressed by —
 *   would need a uniqueness search across every history file to avoid
 *   colliding with the record it came from.
 * - Its artifact filenames come from that new stamp, so two reopens of
 *   one record can't write the same file.
 * - The original record and its files are untouched.
 *
 * The one economy: an artifact the user hasn't edited still points at
 * the file it was loaded from, so reopening to add a prompt doesn't
 * duplicate a screenshot on disk. `session.reopened` holds that until
 * the first edit — see `DetailsSession.reopened`.
 *
 * Needs the "Allow access to file URLs" toggle: every artifact is read
 * back over `file://`. Per-artifact failures degrade rather than fail
 * the reopen — a deleted screenshot opens the page with the same
 * `screenshotError` pane a failed capture would, so the user can still
 * reopen the prompt and the URL.
 */
export async function reopenCapture(
  record: CaptureRecord,
  opener: chrome.tabs.Tab | undefined,
): Promise<void> {
  const directory = await peekCaptureDirectory();
  if (!directory) {
    // Shown after "Couldn't reopen this capture: " on the History page.
    throw new Error(
      "the capture directory couldn't be found, so there is nothing to reopen from.",
    );
  }
  // Records come from `log.json`, which is a file in the user's
  // Downloads folder and can be hand-edited. A `filename` is supposed
  // to be a bare basename; anything else is refused rather than
  // followed:
  //   - `../…` would read outside the capture directory (`fetch`
  //     normalizes it), and
  //   - a bare name that happens to be `log.json` (or a history file)
  //     would load the log as an artifact body and then, on save,
  //     overwrite it — every write uses `conflictAction: 'overwrite'`.
  // The threat model is small (whoever edited the log can read those
  // files anyway), but the blast radius of that second one isn't.
  // `deleteCapture` applies the same rule before deleting a file.
  const readable = (name: string): boolean =>
    !name.includes('/') && !name.includes('\\') && !isLogFileName(name);
  const fileUrl = (name: string): string | null =>
    (readable(name) ? pathToFileUrl(joinCapturePath(directory, name)) : null);
  // Named by full path, as every file read/write failure is, so the
  // user knows where to look.
  const unreadable = (name: string): string =>
    `Couldn't read ${joinCapturePath(directory, name)}.`;
  const now = new Date();
  const ts = compactTimestamp(now);

  // Screenshot. `fetchImageInSW` normalizes the MIME to match the
  // extension it picks, so the bake's sticky-format rule (JPEG source
  // stays JPEG) works on a reopened image exactly as on a fresh one.
  let image: { dataUrl: string; ext: string } | null = null;
  const shotUrl = record.screenshot ? fileUrl(record.screenshot.filename) : null;
  if (shotUrl) image = await fetchImageInSW(shotUrl);
  // A file we could read isn't necessarily an image we can show.
  // `imageExtensionFor` falls back to `unknown` for a blob with no
  // usable MIME, which yields a data URL the page can't decode — an
  // empty preview with the Save box still checked. Treated as a read
  // failure here, not inside `fetchImageInSW`, whose other caller has
  // a lossy page-side fallback worth keeping.
  if (image && image.ext === 'unknown') image = null;
  const ext = image?.ext ?? 'png';

  // Two sets of names. `fresh` is this capture's own, derived from its
  // own stamp — that is what an edit moves the save onto, and what
  // keeps two reopens of one record from writing the same file.
  // `capture.<x>Filename` starts at the *loaded* name instead, because
  // a save that changes nothing should land back on the file it came
  // from rather than copy it. `rebumpFilenameIfLocked` swaps in
  // `bases.<x>` the moment a revision moves.
  const fresh = {
    screenshot: `screenshot-${ts}.${ext}`,
    contents: `contents-${ts}.html`,
    selections: selectionFilenamesFor(ts),
  };
  const capture: InMemoryCapture = {
    screenshotDataUrl: image?.dataUrl ?? '',
    html: '',
    url: record.url,
    title: record.title,
    timestamp: now.toISOString(),
    screenshotFilename: image ? record.screenshot!.filename : fresh.screenshot,
    screenshotOriginalExt: ext,
    contentsFilename: fresh.contents,
  };
  if (record.imageUrl) capture.imageUrl = record.imageUrl;
  // Flags ride separately from the edit stack that produced them:
  // those edits are baked into the bytes and can't be reconstructed.
  if (record.screenshot && image) {
    const { filename: _f, ...flags } = record.screenshot;
    if (Object.keys(flags).length > 0) capture.bakedScreenshotFlags = flags;
  }
  if (record.screenshot && !image) {
    capture.screenshotError = unreadable(record.screenshot.filename);
  } else if (!record.screenshot) {
    // Nothing to read and nothing wrong — the original capture simply
    // didn't save an image. The quiet channel, not `screenshotError`:
    // an error icon would claim a problem, and pairing it with a
    // genuinely unreadable HTML file would read as a total failure
    // headlined by the half that is fine.
    capture.screenshotUnavailable = true;
  }

  const contentsUrl = record.contents ? fileUrl(record.contents.filename) : null;
  const html = contentsUrl ? await readCaptureText(contentsUrl) : null;
  if (html !== null) {
    capture.html = html;
    capture.contentsFilename = record.contents!.filename;
  } else if (record.contents) {
    capture.htmlError = unreadable(record.contents.filename);
  } else {
    // Quietly disabled rather than flagged, same as the image flows:
    // an HTML-less capture isn't a failure to surface.
    capture.htmlUnavailable = true;
  }

  // Only the format the original capture chose exists on disk; the
  // other two rows stay empty, which is what greys them out.
  let selectionBody: string | null = null;
  if (record.selection) {
    const selUrl = fileUrl(record.selection.filename);
    selectionBody = selUrl ? await readCaptureText(selUrl) : null;
    if (selectionBody === null) {
      capture.selectionError = unreadable(record.selection.filename);
    } else {
      capture.selections = { html: '', text: '', markdown: '' };
      capture.selections[record.selection.format] = selectionBody;
      capture.selectionFilenames = {
        ...fresh.selections,
        [record.selection.format]: record.selection.filename,
      };
      // The two formats this capture never wrote. Absent by design,
      // not empty — the page greys them instead of flagging them.
      capture.selectionFormatsUnavailable = (
        Object.keys(SELECTION_EXTENSIONS) as SelectionFormat[]
      ).filter((f) => f !== record.selection!.format);
    }
  }

  const session: Omit<LastCaptureRecord, 'capture'> = {
    // Pinned to the *new* stamp, so the first edit moves the save off
    // the loaded file and onto a name no other reopen can pick.
    bases: {
      screenshot: fresh.screenshot,
      contents: fresh.contents,
      selections: capture.selectionFilenames ? { ...fresh.selections } : undefined,
    },
    reopened: {},
  };
  // Revision 0 is where every counter starts, so "still 0" is exactly
  // "untouched since the reopen".
  if (record.screenshot && image) {
    session.reopened!.screenshot = { filename: record.screenshot.filename, revision: 0 };
  }
  if (record.contents && html !== null) {
    session.reopened!.contents = { filename: record.contents.filename, revision: 0 };
    // The body on disk *is* the edited body, so the flag has to carry
    // — otherwise a reopen would quietly relabel the user's edit as a
    // raw scrape.
    if (record.contents.isEdited) session.htmlEdited = true;
  }
  if (record.selection && selectionBody !== null) {
    const fmt = record.selection.format;
    session.reopened!.selections = { [fmt]: { filename: record.selection.filename, revision: 0 } };
    if (record.selection.isEdited) session.selectionEdited = { [fmt]: true };
  }
  // The prompt and the Save checkboxes are page state, so they ride in
  // `uiState` — the same channel a Restore uses.
  //
  // The checkboxes come from the record rather than from the user's
  // stored Capture-page defaults: this is a reopen of a specific
  // capture, so what *that* capture saved is the better answer than
  // what the user usually saves. An artifact whose file wouldn't load
  // is left unchecked — its row is disabled anyway.
  session.uiState = {
    prompt: record.prompt ?? '',
    saveCheckboxes: {
      screenshot: image !== null,
      html: html !== null,
      selection: selectionBody !== null,
      format: selectionBody !== null ? record.selection!.format : null,
    },
  };
  // `logKey` is deliberately absent: this session has written no row
  // yet, so no row may light up a Restore button for it.
  await openCapturePageWithSession(capture, opener, session);
}

/**
 * Read one capture artifact back as text, or `null` when it can't be
 * read — deleted, moved, or the file-URL toggle off. Callers turn that
 * into the matching per-artifact error so a reopen degrades one row at
 * a time instead of failing outright.
 */
async function readCaptureText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

/**
 * True only when *both* the screenshot and the HTML capture produced
 * actual error strings — i.e. there is nothing useful to render on the
 * Capture page. We deliberately do NOT treat `htmlUnavailable` as a
 * failure here: that flag is set by the image-source / image-tab /
 * upload flows to *quietly* disable the Save HTML row, and pairing
 * that with the (separately-thrown) image-decode failures of those
 * flows is not what this short-circuit is for.
 */
function isTotalCaptureFailure(data: InMemoryCapture): boolean {
  return !!data.screenshotError && !!data.htmlError;
}

/**
 * Combine both halves of a total capture failure into one message for
 * the `?error=` URL. When both halves carry the same string (typical
 * for policy / restricted-URL blocks — the same Chrome runtime error
 * surfaces at both the screenshot and the HTML call sites) we collapse
 * to one line. Otherwise we prefix each half with `Screenshot:` /
 * `HTML:` and join with `\n`; `#capture-failed-message` has
 * `white-space: pre-wrap` so the newline renders.
 */
function getCombinedCaptureError(data: InMemoryCapture): string {
  if (data.screenshotError && data.screenshotError === data.htmlError) {
    return data.screenshotError;
  }
  const errors: string[] = [];
  if (data.screenshotError) errors.push(`Screenshot: ${data.screenshotError}`);
  if (data.htmlError) errors.push(`HTML: ${data.htmlError}`);
  return errors.join('\n');
}

/**
 * Open the Capture page tab next to `opener` and stash the
 * `InMemoryCapture` under the new tab's session-storage key so the
 * page can fetch it via `getDetailsData`. Shared by
 * `startCaptureWithDetails` (toolbar / hotkey path) and
 * `startCaptureWithDetailsFromImage` (image right-click path) so the
 * tab placement, opener bookkeeping, and session-storage key are
 * identical between paths.
 *
 * Also tested removing the right-of-active positioning and relying on
 * Chrome's natural "activate the right neighbor on close" behavior to
 * restore focus to the opener. It didn't pan out: in the headless
 * Playwright tests, after closing a programmatically-opened tab
 * Chrome activates the tab two positions to the right of the closed
 * slot in the original ordering, not the immediate right neighbor.
 * The e2e test caught this. We stick with right-of-active position +
 * explicit re-activation in the `saveDetails` finally block.
 *
 * `openerTabId` helps Chrome group the new tab visually with its
 * opener; it has no role in close-time activation.
 *
 * Placement (window + index + opener link) comes from the shared
 * `tabPlacement` helper in `open-tab.ts` — see there for why the
 * opener's `windowId` has to be named explicitly.
 */
async function openCapturePageWithSession(
  data: InMemoryCapture,
  opener: chrome.tabs.Tab | undefined,
  // Carried fields from a Restore. Derived from `LastCaptureRecord`
  // (which is itself derived from `DetailsSession` via the
  // denylist), so any new `DetailsSession` field that survives
  // promote also reaches `buildSession` here automatically. Note
  // `bases` in particular is included: `data.<x>Filename` on a
  // restored capture is already the most recent bumped name, so
  // rebuilding `bases` from it would feed an already-bumped stem
  // back into `bumpedFilename` and produce names like `…-3-4.png`
  // instead of `…-4.png` on the next save.
  restored?: Omit<LastCaptureRecord, 'capture'>,
): Promise<void> {
  const createProps: chrome.tabs.CreateProperties = {
    url: chrome.runtime.getURL('capture.html'),
    ...(await tabPlacement(opener)),
  };

  // A *reopen* is never a total failure. Both files being unreadable
  // means the toggle is off or the directory moved — but the prompt,
  // URL and title came from the log record, not from disk, and those
  // are often the whole reason for reopening. The per-row error icons
  // say what couldn't be read. (A failed capture is different: there
  // is genuinely nothing to render.)
  if (!restored?.reopened && isTotalCaptureFailure(data)) {
    const message = getCombinedCaptureError(data);
    await createTabWithPlacement({
      ...createProps,
      url: capturePageUrlWithError(message),
    });
    return;
  }

  // A new Capture-page session is about to claim a large chunk of
  // session storage; drop the saved last-capture (low-priority,
  // single-slot) so its bytes don't compete with the fresh capture's
  // quota probe. This runs even on the restore path — the caller
  // will have already saved a local copy of the record to repopulate
  // the new session with — so a Restore that ultimately fails the
  // probe doesn't leave a stale duplicate behind. See
  // `docs/capture-page.md` "Restore last capture".
  //
  // **Except on a reopen**, which keeps the slot until the quota
  // actually needs it (below). A capture replaces the last capture by
  // definition, and a restore consumes the slot — but a reopen does
  // neither. The user asked to reopen something old, and the slot is
  // the only unsaved state in the product: a prompt typed and a
  // drawing drawn on a page closed a minute ago, with nothing else
  // holding them.
  const reopening = restored?.reopened !== undefined;
  if (!reopening) await clearLastCapture();

  // Compress the text artifacts — or drop them, if they're over-cap
  // even compressed — before they can blow the session-storage
  // quota. The Capture page's existing `htmlError` / `selectionError`
  // paths take over from a drop (row greyed-out with an error icon
  // and the message).
  await packCaptureText(data);

  // Build the prospective session up-front so the pre-flight quota
  // check (and the per-tab `set` below) operate on the same value.
  //
  // Spread `restored` first so it brings every carried field (sticky
  // edited flags, the multi-capture filename-bump lock, page-side
  // `uiState`, plus anything added later to `DetailsSession`). The
  // explicit fields below override: `capture` / `openerTabId` are
  // derived fresh, and `bases` falls back to the un-bumped names
  // from the new capture only when no record forwarded them.
  const buildSession = (): DetailsSession => ({
    ...restored,
    capture: data,
    openerTabId: opener?.id,
    bases: restored?.bases ?? {
      screenshot: data.screenshotFilename,
      contents: data.contentsFilename,
      selections: data.selectionFilenames
        ? { ...data.selectionFilenames }
        : undefined,
    },
  });

  // Pre-flight quota check. The session-storage cap is shared with
  // the Ask widget record, so a too-big screenshot (or a near-full
  // session from a prior Ask) can refuse the write. Probe with the
  // prospective session against a placeholder key — we don't have
  // the real tab id yet, but the variation in tabId stringification
  // (≤10 chars) is negligible against a multi-MB payload.
  // On failure we open the Capture page directly on the
  // `?error=...` URL with the size message — the page surfaces it
  // in its "Capture failed" pane instead of the generic
  // "Invalid capture page" pane.
  //
  // We do NOT throw here: returning normally keeps
  // `runWithErrorReporting` from opening a *second* error tab on
  // top of the one we just opened. Same rationale as the
  // post-create race branch below.
  let probe = await checkSessionStorageRoom(
    detailsStorageKey(0),
    buildSession(),
  );
  // The reopen kept the slot; if that is what put us over, spend it
  // now and re-probe. Losing the slot beats refusing the reopen, and
  // this is the only path that reaches the probe still holding it.
  if (!probe.ok && reopening && await clearLastCaptureForQuota()) {
    probe = await checkSessionStorageRoom(detailsStorageKey(0), buildSession());
  }
  if (!probe.ok) {
    const message = `${formatQuotaError('capture', probe, captureBreakdown(data))}\n${CAPTURE_DIRECTLY_HINT}`;
    await createTabWithPlacement({
      ...createProps,
      url: capturePageUrlWithError(message),
    });
    return;
  }

  const tab = await createTabWithPlacement(createProps);
  if (tab.id === undefined) {
    throw new Error('Failed to open Capture page tab');
  }
  try {
    await chrome.storage.session.set({ [detailsStorageKey(tab.id)]: buildSession() });
  } catch (err) {
    // Quota race past the pre-flight (or any other storage failure):
    // redirect the just-opened tab to the error pane so the user
    // sees a real reason instead of the generic "Invalid capture
    // page". Strip Chrome's "Values were not stored." tail — the
    // first sentence already implies it.
    //
    // Same no-throw rationale as the pre-flight branch above: the
    // tab we just opened *is* the error surface, so re-throwing
    // would only get `runWithErrorReporting` to open a duplicate
    // error tab. The tab.update is awaited so a genuine update
    // failure (tab gone) does propagate, in which case the
    // wrapper's fallback path takes over.
    let msgText = err instanceof Error ? err.message : String(err);
    msgText = msgText.replace(/\.?\s*Values were not stored\.?\s*$/, '');
    // Same escape hatch as the pre-flight branch: whatever blocked the
    // session write, the context-menu Save actions skip session storage.
    msgText = `${msgText}\n${CAPTURE_DIRECTLY_HINT}`;
    await chrome.tabs.update(tab.id, { url: capturePageUrlWithError(msgText) });
  }
}

/**
 * Build a `capture.html?error=<encoded>` URL the page reads in its
 * no-session branch to drive the "Capture failed" pane. Centralized
 * so the pre-flight and post-create error paths agree on the param
 * name and encoding.
 */
function capturePageUrlWithError(message: string): string {
  const base = chrome.runtime.getURL('capture.html');
  return `${base}?error=${encodeURIComponent(message)}`;
}

interface GetDetailsMessage {
  action: 'getDetailsData';
}
/**
 * Keys the page can use on `EnsureDownloadedMessage.kind`. The three
 * `selection*` kinds are the same strings as the editable-artifact
 * kinds so the page doesn't juggle two separate enums; see
 * `WIRE_TO_SELECTION_FORMAT` below for the format-side reverse
 * lookup.
 */
type EnsureDownloadedKind =
  | 'screenshot'
  | 'html'
  | 'selectionHtml'
  | 'selectionText'
  | 'selectionMarkdown';

/**
 * Reverse lookup from the wire kind string to a `SelectionFormat`.
 * Keeps the `kind === 'selection…' ? format : undefined` branches
 * off the message handlers.
 */
const WIRE_TO_SELECTION_FORMAT: Partial<Record<EnsureDownloadedKind, SelectionFormat>> = {
  selectionHtml: 'html',
  selectionText: 'text',
  selectionMarkdown: 'markdown',
};

interface EnsureDownloadedMessage {
  action: 'ensureDownloaded';
  /** Which artifact the page wants on disk and a path for. */
  kind: EnsureDownloadedKind;
  /**
   * Page's monotonically-incrementing edit counter at the moment of
   * this request. Only meaningful for `kind === 'screenshot'`; the
   * SW's per-tab cache compares it against the version of the last
   * download and re-downloads on mismatch. HTML messages send 0 (or
   * omit) — the SW never invalidates the HTML cache.
   */
  editVersion?: number;
  /**
   * Highlight-baked PNG data URL, sent only when `kind ===
   * 'screenshot'` and `edits.length > 0` on the page. Used as the
   * download body when a re-download fires. Ignored when the cache
   * matches and we return the existing path.
   */
  screenshotOverride?: string;
}
interface UpdateArtifactMessage {
  action: 'updateArtifact';
  /** Which captured body to replace. */
  kind: EditableArtifactKind;
  /**
   * Full replacement body. Sent by the Capture page when the user
   * saves an edit in the corresponding Edit dialog.
   */
  value: string;
}
interface SaveDetailsMessage {
  action: 'saveDetails';
  screenshot: boolean;
  html: boolean;
  /**
   * Which selection format the user picked on the Capture page, or
   * `null` when no selection is being saved. The three "Save
   * selection as …" rows are mutually exclusive so at most one is
   * ever set.
   */
  selectionFormat: SelectionFormat | null;
  prompt: string;
  /**
   * True when at least one red rectangle, line or arrow (from the
   * Box / Line / Arrow tools) is baked into the saved PNG — markup
   * that falls outside the crop doesn't count, since it isn't in
   * those bytes. Causes the saved record's
   * screenshot artifact to carry `hasHighlights: true` (only when
   * `screenshot` is also true — see capture.ts). Redactions / crops
   * are separate edit kinds and get their own flags.
   */
  highlights: boolean;
  /**
   * True when the baked PNG contains at least one redaction
   * rectangle. Causes the saved record's screenshot artifact to
   * carry `hasRedactions: true` (only when `screenshot` is also
   * true).
   */
  hasRedactions: boolean;
  /**
   * True when the baked PNG was cropped to a user-selected region.
   * Causes the saved record's screenshot artifact to carry
   * `isCropped: true` (only when `screenshot` is also true).
   */
  isCropped: boolean;
  /**
   * True when the Capture page's Pause button was armed for this
   * save. Sets `skipInWatcher: true` on the log record so watchers
   * pass the capture over. Absent on every other save path — the
   * button only exists on the Capture page.
   */
  skipInWatcher?: boolean;
  /** Edit counter — same meaning as on `EnsureDownloadedMessage`. */
  editVersion?: number;
  /**
   * Optional replacement screenshot data URL with the user's
   * highlights baked into the PNG bytes. The Capture page sends this
   * only when the user both drew highlights and chose to save the
   * screenshot — otherwise the original (un-annotated) capture in
   * session storage is used as-is.
   */
  screenshotOverride?: string;
  /**
   * Default `true` — close the Capture page tab after the save
   * finishes (matches the long-standing Capture-button behavior).
   * The Capture page sends `false` for shift-click, which keeps the
   * tab open so the user can immediately Ask, retake, or hand-edit
   * without the page disappearing under them. The session storage
   * for this tab is dropped either way; staying open just means the
   * user keeps the preview they're already looking at.
   */
  closeAfter?: boolean;
}
interface CloseCapturePageMessage {
  /**
   * Standalone close request from the Capture page. Used by the
   * Ask path when the user ctrl-clicks Ask: the SW closes this tab
   * and re-activates the opener using the same dance saveDetails
   * does on its happy path. Sent only after a successful Ask so the
   * user doesn't lose access to the preview on a failure.
   */
  action: 'closeCapturePage';
}
interface PushUiStateMessage {
  /**
   * Best-effort page → SW push of the Capture page's UI state
   * (prompt, save checkboxes, drawing edits + undo stack, selected
   * tool). The handler merges the incoming partial into
   * `session.uiState`. The promoted `lastCapture` record reads this
   * field, so subsequent Restore-last-capture clicks rehydrate the
   * same page state.
   *
   * Page debounces drawing / prompt pushes (small handful of changes
   * per second at most) and flushes synchronously on `pagehide`, so
   * the SW only ever sees this at human-input cadence.
   */
  action: 'pushUiState';
  ui: CapturePageUiState;
}
interface InitializeUploadSessionMessage {
  /**
   * Sent by the Capture page when it loads with `?upload=true` and
   * the user has picked a local image file. The page reads the file
   * via `FileReader.readAsDataURL` and forwards the data URL +
   * filename + MIME type here. The handler synthesizes an
   * `InMemoryCapture` (no html, no selection, `htmlUnavailable: true`,
   * `useImageFlowDefaults: true`) and stashes the matching
   * `DetailsSession` under this tab's key, so the page can fall back
   * into the normal `loadData` happy-path on the next round-trip.
   */
  action: 'initializeUploadSession';
  dataUrl: string;
  filename: string;
  mimeType: string;
}
interface CopyAnnotationsMessage {
  /**
   * More-menu "Copy annotations": stash the page's current edit stack
   * + applied crop in the private annotation clipboard so another
   * Capture page can paste it. Replaces any previous copy.
   */
  action: 'copyAnnotations';
  payload: AnnotationTransfer;
}
interface GetTransferableAnnotationsMessage {
  /**
   * Read one of the two annotation sources the More menu can paste
   * from — the private clipboard, or the saved last capture. Called
   * on every More-menu open (both sources at once) so the two menu
   * items can compute their enabled state and tooltips synchronously
   * from then on; the payloads are pure geometry, so re-reading them
   * per open is cheaper than keeping a listener in sync.
   */
  action: 'getTransferableAnnotations';
  source: AnnotationTransferSource;
}
type DetailsMessage =
  | GetDetailsMessage
  | EnsureDownloadedMessage
  | UpdateArtifactMessage
  | SaveDetailsMessage
  | CloseCapturePageMessage
  | PushUiStateMessage
  | CopyAnnotationsMessage
  | GetTransferableAnnotationsMessage
  | InitializeUploadSessionMessage;

/**
 * Read the per-tab DetailsSession out of session storage. Returns
 * `undefined` when the entry is missing (e.g. the user closed the
 * Capture page tab between message dispatch and handler, or the SW was
 * torn down and lost the in-memory link). Most callers wrap this
 * with `requireDetailsSession` to throw; `getDetailsData` calls it
 * directly so it can no-op silently and let the page render a
 * blank state instead of surfacing an error.
 */
async function loadDetailsSession(tabId: number): Promise<DetailsSession | undefined> {
  const key = detailsStorageKey(tabId);
  const stored = await chrome.storage.session.get(key);
  return stored[key] as DetailsSession | undefined;
}

/**
 * Throwing wrapper around `loadDetailsSession`. Use this from
 * handlers that can't sensibly proceed without a session (the
 * `ensureDownloaded` and `saveDetails` paths).
 */
async function requireDetailsSession(tabId: number): Promise<DetailsSession> {
  const session = await loadDetailsSession(tabId);
  if (!session) throw new Error('Capture data missing for Capture page tab');
  return session;
}

/**
 * Persist a (possibly mutated) DetailsSession back to session
 * storage under the same per-tab key. Used after we update the
 * `downloads` cache so future Copy / Capture clicks can reuse the
 * already-downloaded files.
 */
async function saveDetailsSession(tabId: number, session: DetailsSession): Promise<void> {
  await chrome.storage.session.set({ [detailsStorageKey(tabId)]: session });
}

/** The last piece of work queued on each tab's session. */
const sessionWork = new Map<number, Promise<unknown>>();

/**
 * Run `fn` once all earlier work on this tab's session has finished.
 *
 * Every handler that changes a session loads it, edits it and writes
 * the whole thing back, so two running at once lose one's changes. The
 * page pushes its UI state on a timer, which could land in the middle
 * of a save: the push then wrote back a copy without the save's
 * `logKey` and filename locks, or brought back a session the save had
 * just removed.
 *
 * `fn` must not wait for other work queued on the same tab.
 */
function inSessionOrder(tabId: number, fn: () => Promise<void>): Promise<void> {
  const next = (sessionWork.get(tabId) ?? Promise.resolve()).then(fn);
  const settled = next.catch(() => undefined).then(() => {
    if (sessionWork.get(tabId) === settled) sessionWork.delete(tabId);
  });
  sessionWork.set(tabId, settled);
  return next;
}

/**
 * Close the Capture page tab. Used by the saveDetails happy path
 * and the standalone closeCapturePage handler.
 *
 * `focusOpener` controls whether we first activate the opener tab
 * (the page the user originally captured from):
 *   - `true` for saveDetails — the user just saved a record and
 *     has no reason to stay on a tab that's about to vanish, so
 *     dropping them back on the source page is the natural next
 *     step. Chrome's own close-time pick isn't reliably the right
 *     neighbor (in headless Playwright tests it activates the tab
 *     two positions right of the closed slot), hence the explicit
 *     re-activation. Order matters: activate first, then remove —
 *     removing first would let Chrome briefly flash its own pick.
 *   - `false` for the Ask ctrl-click path — `sendToAi` already
 *     focused the provider tab so the user can watch the answer
 *     stream in. Re-activating the opener here would yank focus
 *     back to the original screenshot tab, which defeats the
 *     point of the close-and-watch gesture.
 */
async function closeCapturePageTab(
  tabId: number,
  openerTabId: number | undefined,
  focusOpener: boolean,
): Promise<void> {
  if (focusOpener && openerTabId !== undefined) {
    try {
      await chrome.tabs.update(openerTabId, { active: true });
    } catch (err) {
      // Best-effort: if the opener was closed during the Capture
      // page flow, just log and proceed with the close.
      console.info('[SeeWhatISee] failed to focus opener tab:', err);
    }
  }
  try {
    await chrome.tabs.remove(tabId);
  } catch (err) {
    // Best-effort cleanup.
    console.info('[SeeWhatISee] failed to close Capture page tab:', err);
  }
}

/**
 * Shared skeleton for the ensure*Downloaded helpers. All three (and
 * any future ones) follow the same shape:
 *
 *   1. Load session.
 *   2. Precondition check (optional) — throw if the capture
 *      doesn't carry what the artifact needs.
 *   3. Cache hit? Return the cached path immediately. The "is this
 *      cache entry still valid?" decision is parameterized via
 *      `getCachedPath` so the screenshot path can compare
 *      `editVersion` and invalidate, while html/selection just
 *      accept any existing entry.
 *   4. Start the download + wait for it to complete.
 *   5. Re-read the session and either (a) commit the new entry or
 *      (b) defer to a newer entry another concurrent call wrote
 *      while our download was in flight. `shouldCommit` lets the
 *      screenshot branch override this when our version is still
 *      as fresh as the committed one.
 *   6. Return the on-disk path.
 *
 * Concurrency: the read-modify-write on `session.downloads` is not
 * atomic, so callers run inside `inSessionOrder`. Otherwise two
 * downloads finishing close together could lose one's cache entry.
 */
async function ensureArtifactDownloaded<T extends { downloadId: number; path: string }>(
  tabId: number,
  options: {
    /** Returns the path of a still-valid cached entry, or
     * `undefined` to force a fresh download. */
    getCachedPath: (session: DetailsSession) => string | undefined;
    /** Throws if the session state can't support this artifact. */
    precondition?: (session: DetailsSession) => void;
    /** Write the file, resolving once it has landed. */
    startDownload: (capture: InMemoryCapture) => Promise<number>;
    /** Build the cache entry object for the downloaded file. */
    makeCacheEntry: (downloadId: number, path: string) => T;
    /**
     * Decide whether our just-completed download should win over a
     * cache entry another concurrent call (or an edit handler) may
     * have committed / dropped while we were waiting. Gets both
     * the re-read session and the current per-kind cache entry:
     *   - html / selection: `!fresh && freshSession[kind]Edited ===
     *     wasEditedAtStart` — refuse to commit when an edit landed
     *     during our download (our on-disk bytes are pre-edit).
     *   - screenshot: `!fresh || our editVersion >= fresh.editVersion`.
     */
    shouldCommit: (fresh: T | undefined, freshSession: DetailsSession) => boolean;
    /** Read the currently committed cache entry (if any) out of the
     * session. Used to feed `shouldCommit` and to detect mid-flight
     * writes that invalidate our completed download. */
    getCurrentEntry: (session: DetailsSession) => T | undefined;
    /** Commit the new cache entry under the right key. Selection
     * artifacts nest under `downloads.selections[format]`, which
     * a flat key can't express — hence the callback. */
    setCacheEntry: (session: DetailsSession, entry: T) => void;
  },
): Promise<string> {
  const session = await requireDetailsSession(tabId);
  if (options.precondition) options.precondition(session);

  const cachedPath = options.getCachedPath(session);
  if (cachedPath !== undefined) return cachedPath;

  const downloadId = await options.startDownload(session.capture);
  // The writer has already waited the download out (and thrown, with
  // the file named, if it failed), so this is just the path lookup:
  // one `search` that returns on its first poll.
  const path = await waitForDownloadComplete(downloadId);

  const fresh = await requireDetailsSession(tabId);
  const freshCached = options.getCurrentEntry(fresh);
  if (options.shouldCommit(freshCached, fresh)) {
    fresh.downloads = fresh.downloads ?? {};
    options.setCacheEntry(fresh, options.makeCacheEntry(downloadId, path));
    await saveDetailsSession(tabId, fresh);
  }
  return path;
}

/**
 * Re-pin `capture.<artifact>Filename` to whatever
 * `nextSaveFilename` says it should be right now, given the
 * artifact's current revision and any locked filename from a
 * previous `recordDetailedCapture`. Drops the matching
 * `downloads.<artifact>` cache entry when the filename changes so
 * the next `ensureArtifactDownloaded` call re-materializes under
 * the new name. No-op when nothing's changed.
 *
 * Persists eagerly because the follow-on `ensureArtifactDownloaded`
 * re-loads the session via `requireDetailsSession`.
 */
async function rebumpFilenameIfLocked(
  tabId: number,
  adapter: {
    getBase: (s: DetailsSession) => string | undefined;
    getCurrentFilename: (s: DetailsSession) => string;
    setCurrentFilename: (s: DetailsSession, name: string) => void;
    getSaved: (s: DetailsSession) => { bumpIndex: number; revision: number } | undefined;
    getReopened?: (s: DetailsSession) => { filename: string; revision: number } | undefined;
    getCurrentRevision: (s: DetailsSession) => number;
    dropCache: (s: DetailsSession) => void;
  },
): Promise<void> {
  const session = await requireDetailsSession(tabId);
  // No lock yet → never any bump to apply; the current filename
  // already is the base. Early-returning here means the
  // `getBase ?? getCurrentFilename` fallback never has to make a
  // judgment call about what to splice a `-N` into. (The fallback
  // would matter if `bases.<x>` were missing while `saved.<x>`
  // existed — but every path that writes `saved` was preceded by a
  // session that pinned `bases` at creation, so the two go together.)
  const saved = adapter.getSaved(session);
  const reopened = adapter.getReopened?.(session);
  // A reopened session has a filename to move *off* even before its
  // first save: it starts out naming the file it was loaded from.
  if (!saved && !reopened) return;
  // Same revision as the previous save (or as the reopen, before
  // there is a save) → the current filename
  // already names the on-disk file we'd be re-locking. Skip the
  // recompute: `nextSaveFilename` derives from `bases.<x>`, which
  // carries the *original* extension, so for a screenshot that
  // landed at `.png` via the bake-in rewrite this would stomp the
  // ext back to `.jpg` and drop the cache. The downstream rewrite
  // block keeps ext in sync with bytes; rebumping on same revision
  // can only break that invariant. (See `docs/capture-page.md`
  // "Multi-capture filename strategy" for the full failure chain.)
  const currentRevision = adapter.getCurrentRevision(session);
  if ((saved ?? reopened)!.revision === currentRevision) return;
  const base = adapter.getBase(session) ?? adapter.getCurrentFilename(session);
  const desired = nextSaveFilename(base, saved, currentRevision, reopened);
  if (desired === adapter.getCurrentFilename(session)) return;
  adapter.setCurrentFilename(session, desired);
  adapter.dropCache(session);
  await saveDetailsSession(tabId, session);
}

/**
 * Materialize the screenshot file on disk if needed and return its
 * absolute on-disk path. Cache key is `editVersion`: a change means
 * the user drew / undid / cleared a highlight, so the on-disk PNG
 * is stale and we re-download with the page's freshly baked-in
 * override. Same-version reads hit the cache.
 *
 * Multi-capture filename strategy: before the cache check, re-pin
 * `capture.screenshotFilename` via `rebumpFilenameIfLocked` so a
 * second save against locked-then-edited bytes lands at a fresh
 * `-N` filename rather than overwriting the previously-recorded
 * file. The screenshot's revision is the page-supplied
 * `editVersion` (no separate counter — the page already
 * monotonically bumps it on every edit).
 *
 * Concurrency: a fast user clicking Copy → drawing → clicking Copy
 * again can interleave two in-flight downloads on the same tab. The
 * `shouldCommit` predicate keeps a slow v1 download from clobbering
 * a v2 entry that's already landed; the wait-for-complete latency
 * is the only window where this matters.
 *
 * The pre-rewrite of `screenshotFilename` below is its own non-atomic
 * read-modify-write on session, separate from the re-read inside
 * `ensureArtifactDownloaded`. Two concurrent calls with different
 * override states could in theory write bytes from override A under
 * a filename derived from override B; the cache `shouldCommit`
 * predicate still picks the right winner for `recordDetailedCapture`,
 * so `log.json` stays correct, but a stray on-disk file may carry
 * mismatched bytes. Real users can't click fast enough to hit this;
 * a per-tab mutex would close it if needed.
 */
export async function ensureScreenshotDownloaded(
  tabId: number,
  editVersion: number,
  screenshotOverride: string | undefined,
): Promise<string> {
  // Re-pin the filename for any previous lock (multi-capture bump
  // strategy) before we sync its extension below — order matters:
  // bumpedFilename splices `-N` into the stem while preserving the
  // existing extension, so doing the bump first and the extension
  // rewrite second produces the right `<stem>-N.png` for an
  // override-on-edit save against an originally-non-PNG image.
  await rebumpFilenameIfLocked(tabId, {
    getBase: (s) => s.bases?.screenshot,
    getCurrentFilename: (s) => s.capture.screenshotFilename,
    setCurrentFilename: (s, name) => { s.capture.screenshotFilename = name; },
    getSaved: (s) => s.saved?.screenshot,
    getReopened: (s) => s.reopened?.screenshot,
    getCurrentRevision: () => editVersion,
    dropCache: (s) => {
      if (s.downloads?.screenshot) {
        const copy = { ...s.downloads };
        delete copy.screenshot;
        s.downloads = copy;
      }
    },
  });
  // Sync the filename's extension to the bytes we're about to write.
  // The Capture-page bake (`renderHighlightedImage`) emits the same
  // format as the source for JPG, and PNG for everything else (sticky
  // output format — see `bakeMime` on the page side). So the override's
  // own MIME prefix is the authoritative source for the target ext:
  // `image/jpeg` → `.jpg`, anything else → `.png`. With no override we
  // write the original bytes verbatim and the filename reverts to the
  // pre-bake extension (tracked in `screenshotOriginalExt`). Doing the
  // rewrite before download — and persisting the session — keeps
  // `recordDetailedCapture` (which reads `capture.screenshotFilename`)
  // in sync with the actual bytes even when the user toggles edits
  // between Copy and Capture clicks.
  //
  // Skip the rewrite on a cache hit at the requested `editVersion`:
  // the page short-circuits `screenshotOverride` to undefined when
  // re-copying at an unchanged version (since the SW will cache-hit
  // anyway), but the absence of an override does NOT mean "no edits."
  // Reading `screenshotOverride === undefined` as "revert to original
  // ext" would flip a previously-baked `.png` filename back to `.jpg`
  // on the second copy click — the on-disk bytes are still PNG (cache
  // hit, no re-download), so `capture.screenshotFilename` and
  // `recordDetailedCapture`'s eventual log entry would lie about the
  // file's contents.
  //
  // Skipped on an untouched *reopened* screenshot too. Its filename is
  // the one the file was loaded under, which is by definition already
  // in sync with its own bytes — while `screenshotOriginalExt` is what
  // `imageExtensionFor` derived from the re-fetched blob, and the two
  // differ for a non-canonical extension on disk (`.jpeg`, uppercase).
  // Rewriting would write a second identical file under the
  // canonicalized name and lose the point of the reopen economy.
  const pre = await requireDetailsSession(tabId);
  const cached = pre.downloads?.screenshot;
  const cacheHit = cached !== undefined && cached.editVersion === editVersion;
  const untouchedReopen = pre.reopened?.screenshot?.revision === editVersion;
  if (!cacheHit && !untouchedReopen) {
    const targetExt = screenshotOverride
      ? extFromDataUrl(screenshotOverride)
      : pre.capture.screenshotOriginalExt;
    // Skip the rewrite if `screenshotOriginalExt` is empty — currently
    // unreachable (every constructor sets it) but the regex would
    // otherwise produce a trailing-dot filename.
    if (targetExt) {
      const targetFilename = pre.capture.screenshotFilename.replace(
        /\.[^.]+$/,
        `.${targetExt}`,
      );
      if (targetFilename !== pre.capture.screenshotFilename) {
        pre.capture.screenshotFilename = targetFilename;
        await saveDetailsSession(tabId, pre);
      }
    }
  }
  return ensureArtifactDownloaded(tabId, {
    getCachedPath: (s) => {
      const c = s.downloads?.screenshot;
      return c && c.editVersion === editVersion ? c.path : undefined;
    },
    startDownload: (capture) => downloadScreenshot(capture, screenshotOverride),
    makeCacheEntry: (downloadId, path) => ({ downloadId, editVersion, path }),
    shouldCommit: (fresh) => !fresh || editVersion >= fresh.editVersion,
    getCurrentEntry: (s) => s.downloads?.screenshot,
    setCacheEntry: (s, entry) => {
      s.downloads!.screenshot = entry;
    },
  });
}

/**
 * Build the `shouldCommit` predicate used by `ensureHtmlDownloaded`
 * / `ensureSelectionDownloaded`. Closes over the pre-download value
 * of the artifact's sticky "edited" flag so the predicate can
 * refuse to commit when an Edit-dialog save landed while our
 * download was in flight — if it committed blindly, the on-disk
 * file would hold pre-edit bytes but the eventual log record's
 * `isEdited: true` would claim otherwise.
 *
 * The `readEdited` callback lets callers point at either the flat
 * `htmlEdited` flag or the per-format `selectionEdited[format]`
 * entry without the helper having to know the shape.
 */
function editableShouldCommit(
  readEdited: (session: DetailsSession) => boolean,
  wasEditedAtStart: boolean,
): (fresh: unknown, freshSession: DetailsSession) => boolean {
  return (fresh, freshSession) => {
    if (fresh) return false;
    return readEdited(freshSession) === wasEditedAtStart;
  };
}

/**
 * Materialize the HTML file on disk if needed and return its
 * absolute on-disk path. The cache is unconditional until the user
 * saves an edit in the Edit HTML dialog — the `updateArtifact`
 * handler drops the cache entry so the next call re-downloads with
 * the edited body under the same pinned `contentsFilename`.
 *
 * Throws when the capture carries an `htmlError` (scrape failed at
 * capture time). Under normal use the page's Save HTML checkbox and
 * Copy / Edit buttons are disabled in that case, so this branch is
 * unreachable; it's a belt-and-suspenders guard so a stale page
 * message can't write an empty HTML file.
 */
export async function ensureHtmlDownloaded(tabId: number): Promise<string> {
  await rebumpFilenameIfLocked(tabId, {
    getBase: (s) => s.bases?.contents,
    getCurrentFilename: (s) => s.capture.contentsFilename,
    setCurrentFilename: (s, name) => { s.capture.contentsFilename = name; },
    getSaved: (s) => s.saved?.html,
    getReopened: (s) => s.reopened?.contents,
    getCurrentRevision: (s) => s.revisions?.html ?? 0,
    dropCache: (s) => {
      if (s.downloads?.html) {
        const copy = { ...s.downloads };
        delete copy.html;
        s.downloads = copy;
      }
    },
  });
  // Snapshot the sticky edited flag so the commit predicate can
  // detect an Edit-dialog save landing mid-flight and skip committing
  // a cache entry whose on-disk file holds pre-edit bytes.
  const pre = await requireDetailsSession(tabId);
  const wasEdited = pre.htmlEdited === true;
  return ensureArtifactDownloaded(tabId, {
    precondition: (s) => {
      if (s.capture.htmlError) {
        throw new Error(`HTML not captured: ${s.capture.htmlError}`);
      }
    },
    getCachedPath: (s) => s.downloads?.html?.path,
    startDownload: downloadHtml,
    makeCacheEntry: (downloadId, path) => ({ downloadId, path }),
    shouldCommit: editableShouldCommit((s) => s.htmlEdited === true, wasEdited),
    getCurrentEntry: (s) => s.downloads?.html,
    setCacheEntry: (s, entry) => {
      s.downloads!.html = entry;
    },
  });
}

/**
 * Materialize the selection file on disk if needed and return its
 * absolute on-disk path. Cache + invalidation policy mirrors
 * `ensureHtmlDownloaded`: unconditional until the user saves in the
 * Edit selection dialog, with the same pre-start snapshot of
 * `selectionEdited` protecting a mid-flight download from
 * committing a stale cache entry.
 *
 * Throws when the capture carries a `selectionError` (scrape failed
 * at capture time) or when no selection was present. Under normal
 * use the page's Save selection checkbox and Copy / Edit buttons are
 * disabled in both cases, so this branch is unreachable; it's a
 * belt-and-suspenders guard so a stale page message can't write an
 * empty file.
 */
export async function ensureSelectionDownloaded(
  tabId: number,
  format: SelectionFormat,
): Promise<string> {
  await rebumpFilenameIfLocked(tabId, {
    getBase: (s) => s.bases?.selections?.[format],
    getCurrentFilename: (s) => s.capture.selectionFilenames?.[format] ?? '',
    setCurrentFilename: (s, name) => {
      if (!s.capture.selectionFilenames) return;
      s.capture.selectionFilenames = {
        ...s.capture.selectionFilenames,
        [format]: name,
      };
    },
    getSaved: (s) => s.saved?.selections?.[format],
    getReopened: (s) => s.reopened?.selections?.[format],
    getCurrentRevision: (s) => s.revisions?.selection?.[format] ?? 0,
    dropCache: (s) => {
      if (s.downloads?.selections?.[format]) {
        const copy = { ...s.downloads.selections };
        delete copy[format];
        s.downloads = { ...s.downloads, selections: copy };
      }
    },
  });
  const pre = await requireDetailsSession(tabId);
  const wasEdited = pre.selectionEdited?.[format] === true;
  return ensureArtifactDownloaded(tabId, {
    precondition: (s) => {
      if (s.capture.selectionError) {
        throw new Error(`Selection not captured: ${s.capture.selectionError}`);
      }
      if (!s.capture.selections || !s.capture.selectionFilenames) {
        throw new Error('No selection was captured');
      }
      if (isBlankText(s.capture.selections[format])) {
        throw new Error(noSelectionContentMessage(format));
      }
    },
    getCachedPath: (s) => s.downloads?.selections?.[format]?.path,
    startDownload: (capture) => downloadSelection(capture, format),
    makeCacheEntry: (downloadId, path) => ({ downloadId, path }),
    shouldCommit: editableShouldCommit(
      (s) => s.selectionEdited?.[format] === true,
      wasEdited,
    ),
    getCurrentEntry: (s) => s.downloads?.selections?.[format],
    setCacheEntry: (s, entry) => {
      s.downloads!.selections = { ...(s.downloads!.selections ?? {}), [format]: entry };
    },
  });
}

/**
 * Per-kind spec driving the generic `updateArtifact` handler. Each
 * entry says how to commit the edited body to the session and how
 * to drop the matching `session.downloads` entry so the next Copy /
 * Capture re-materializes under the same pinned filename.
 *
 * The three `selection*` kinds mirror the `SelectionFormat` values:
 * each writes its own slot under `capture.selections[fmt]` + flips
 * `session.selectionEdited[fmt] = true` + drops
 * `session.downloads.selections[fmt]`. A selection-markdown edit
 * doesn't touch the HTML or text bodies — on the Capture page each
 * format row has its own Edit dialog.
 *
 * New editable artifact kinds add one entry here (and one to the
 * `EditableArtifactKind` literal union); the handler loop and the
 * surrounding session bookkeeping stay untouched.
 */
interface EditableArtifactSpec {
  /** Write the edited body into the right slot on the session.
   *  `value` arrives storage-ready — already run through
   *  `packTextForStorage`. */
  write: (session: DetailsSession, value: MaybePackedText) => void;
  /** Drop the matching `session.downloads` entry so the next
   *  materialization re-downloads with the edited body. */
  dropDownload: (session: DetailsSession) => void;
}

function selectionEditableSpec(format: SelectionFormat): EditableArtifactSpec {
  return {
    write: (s, v) => {
      if (s.capture.selections) s.capture.selections[format] = v;
      s.selectionEdited = { ...(s.selectionEdited ?? {}), [format]: true };
      // Bump the per-format revision so a subsequent save can tell
      // the body has changed since the last `recordDetailedCapture`
      // and pick a fresh `-N` filename. The `saved` snapshot frozen
      // at the previous save's revision is the comparison baseline;
      // see nextSaveFilename above.
      const before = s.revisions?.selection?.[format] ?? 0;
      s.revisions = {
        ...(s.revisions ?? {}),
        selection: {
          ...(s.revisions?.selection ?? {}),
          [format]: before + 1,
        },
      };
    },
    dropDownload: (s) => {
      if (s.downloads?.selections && format in s.downloads.selections) {
        const copy = { ...s.downloads.selections };
        delete copy[format];
        s.downloads = { ...s.downloads, selections: copy };
      }
    },
  };
}

const EDITABLE_ARTIFACTS: Record<EditableArtifactKind, EditableArtifactSpec> = {
  html: {
    write: (s, v) => {
      s.capture.html = v;
      s.htmlEdited = true;
      // Same rationale as selectionEditableSpec — bump the html
      // revision so the next save knows the body has diverged from
      // whatever the last `recordDetailedCapture` locked.
      const before = s.revisions?.html ?? 0;
      s.revisions = { ...(s.revisions ?? {}), html: before + 1 };
    },
    dropDownload: (s) => {
      if (s.downloads?.html) {
        const copy = { ...s.downloads };
        delete copy.html;
        s.downloads = copy;
      }
    },
  },
  selectionHtml: selectionEditableSpec('html'),
  selectionText: selectionEditableSpec('text'),
  selectionMarkdown: selectionEditableSpec('markdown'),
};

/**
 * Which `capture.*Error` field guards a given editable kind. HTML
 * gates on its own scrape error; every selection format currently
 * gates on the shared `selectionError` because today's
 * `captureBothToMemory` produces all three bodies from one
 * `executeScript` call, so a failure is shared by all formats. If
 * per-format scrape errors ever land (each format failing
 * independently), this map becomes a per-format lookup —
 * `selectionHtmlError` / `selectionTextError` / etc. on
 * `InMemoryCapture`.
 */
const EDIT_GUARD_ERROR: Record<EditableArtifactKind, 'htmlError' | 'selectionError'> = {
  html: 'htmlError',
  selectionHtml: 'selectionError',
  selectionText: 'selectionError',
  selectionMarkdown: 'selectionError',
};

/**
 * Would swapping one selection format's body for `nextStoredBytes`
 * push the bundle over its cap? Returns the user-facing message when
 * it would, `undefined` otherwise.
 *
 * Charges the *other* two formats what they currently cost in
 * storage and adds the candidate, so an edit is judged against the
 * same total `packCaptureSelections` enforces. Without it, three
 * individually-legal edits could sum past the cap and only fail at
 * the generic `set` rejection.
 */
function selectionBundleOverflow(
  session: DetailsSession,
  kind: Exclude<EditableArtifactKind, 'html'>,
  nextStoredBytes: number,
): string | undefined {
  const sel = session.capture.selections;
  // No bundle to overflow. Not an approval — the caller's guard has
  // already refused this edit before we get here.
  if (!sel) return undefined;
  const edited = SELECTION_EDIT_KIND_FORMAT[kind];
  let total = nextStoredBytes;
  for (const f of ['html', 'text', 'markdown'] as SelectionFormat[]) {
    if (f !== edited) total += storedLength(sel[f]);
  }
  if (total <= selectionStoredCapBytes) return undefined;
  return textTooLargeMessage(total, selectionStoredCapBytes);
}

/** Which selection format each editable selection kind writes. */
const SELECTION_EDIT_KIND_FORMAT: Record<
  Exclude<EditableArtifactKind, 'html'>,
  SelectionFormat
> = {
  selectionHtml: 'html',
  selectionText: 'text',
  selectionMarkdown: 'markdown',
};

/**
 * Apply an Edit-dialog save to the given session: replace the body
 * + set the sticky edited flag + drop the corresponding download
 * cache so the next Copy / Capture re-downloads with the edited
 * content at the pinned filename. Mutates `session` in place;
 * caller must persist via `saveDetailsSession`.
 *
 * Throws when the matching `*Error` is set on the capture (scrape
 * failed at capture time). Under normal use the page-side Edit
 * button is disabled in that case, so the message never arrives;
 * the throw is a defense-in-depth guard so a stray `updateArtifact`
 * can't write content the SW would then refuse to materialize via
 * its `ensure*Downloaded` precondition — leaving the sticky edit
 * flag set on a body the user can never actually save.
 */
function applyArtifactEdit(
  session: DetailsSession,
  kind: EditableArtifactKind,
  value: MaybePackedText,
): void {
  // Image-flow sessions never scrape page HTML, so a stray
  // `updateArtifact { kind: 'html' }` would otherwise quietly seed
  // `capture.html` from `''` to whatever the user typed — and then
  // `ensureHtmlDownloaded` would happily materialize it. The
  // page-side Edit HTML button is disabled on `htmlUnavailable`, so
  // this is unreachable in practice; the guard is defense-in-depth
  // matching the `*Error` guard below.
  if (kind === 'html' && session.capture.htmlUnavailable === true) {
    throw new Error('Cannot edit html: HTML was not captured');
  }
  // Selection-edit on a session that never scraped a selection at
  // all (no `selections`, no `selectionError`). The body-write
  // helper short-circuits in this case but still flips the
  // sticky `selectionEdited[fmt]` flag, which would then ride on a
  // record whose ensureSelectionDownloaded precondition correctly
  // refuses to materialize the file. Refuse the edit upfront so
  // the flag never lands. Same image-flow no-selection scenario
  // as the html guard above.
  if (kind !== 'html' && !session.capture.selections) {
    throw new Error('Cannot edit selection: no selection was captured');
  }
  const reason = session.capture[EDIT_GUARD_ERROR[kind]];
  if (reason) {
    throw new Error(`Cannot edit ${kind}: ${reason}`);
  }
  const spec = EDITABLE_ARTIFACTS[kind];
  spec.write(session, value);
  spec.dropDownload(session);
}

/**
 * Install the runtime.onMessage + tabs.onRemoved listeners that
 * drive the Capture page (data fetch, artifact materialization,
 * edit saves, final save-and-close, session cleanup on tab close).
 */
export function installDetailsMessageHandlers(): void {
  chrome.runtime.onMessage.addListener((msg: DetailsMessage, sender, sendResponse) => {
    const tabId = sender.tab?.id;
    if (tabId === undefined) return false;

    if (msg.action === 'getDetailsData') {
      void inSessionOrder(tabId, async () => {
        // Page on first load shouldn't error if the SW lost its
        // session — let it render a blank state instead. Hence the
        // non-throwing `loadDetailsSession`, unlike the
        // `requireDetailsSession` call in `saveDetails`.
        const session = await loadDetailsSession(tabId);
        if (!session) {
          sendResponse(undefined);
          return;
        }
        // Forward the fields the page actually renders or mirrors:
        // the preview image, the captured URL, the HTML body (for
        // byte counting + the Edit HTML dialog), and the three
        // selection bodies (for the Edit-selection dialogs and for
        // enabling each Save-selection-as-… row — presence of a
        // non-empty string in the matching format plays the role
        // the old `hasSelection` flag did). File paths are not sent
        // here; they come back via the on-demand `ensureDownloaded`
        // round-trip when a Copy button is clicked.
        //
        // `htmlError` / `selectionError` propagate any scrape failure
        // from `captureBothToMemory` so the page can grey out the
        // corresponding rows and show an error icon with the reason.
        //
        // `capturePageDefaults` carries the user's stored Save-
        // checkbox preferences (split by selection-presence). The
        // page applies the matching branch on first paint, so the
        // initial state of the screenshot / HTML / selection
        // checkboxes + the format radio reflects what the user picked
        // on the Options page — independent of the with-selection
        // click default.
        //
        // Image-context sessions get a synthetic defaults object that
        // overrides Save HTML to false (it's not even captured) and
        // checks Save Selection by default if a selection was scraped
        // — the right-clicked image plus its caption is the
        // expected pairing in this flow. The user's own
        // `capturePageDefaults` is preserved for the toolbar /
        // hotkey path.
        //
        // Gated on the explicit `useImageFlowDefaults` flag rather
        // than on `imageUrl` (which the right-click flow sets but the
        // upload flow does not — upload has no source URL to record)
        // or `htmlUnavailable` (an implementation detail of how the
        // flow is currently realized). The flag stays decoupled so
        // future flows can mix and match.
        const userDefaults = await getCaptureDetailsDefaults();
        const capturePageDefaults = session.capture.useImageFlowDefaults
          ? imageFlowDefaults(userDefaults)
          : userDefaults;
        // The page mirrors these bodies into `captured.*` for the
        // Edit dialogs, Copy, Save-as and the size pills — all of
        // which want plain text — so compression stops here.
        // A page holding a few MB in a JS string is unremarkable;
        // it's *storage* that's scarce, and the packed copy stays in
        // the session record either way.
        //
        // A decompression failure shouldn't cost the user the whole
        // capture, so it degrades to the same `htmlError` path a
        // failed scrape uses: Save HTML greyed out and explained,
        // image / URL / prompt / selection untouched.
        //
        // Recorded *on the capture* and persisted, not just placed in
        // this response. Every other "HTML is unusable" state lives
        // on the session, and `ensureHtmlDownloaded`'s precondition
        // reads `capture.htmlError` — leave it unset and a stale page
        // message could still reach `downloadHtml`, where the same
        // decode would fail again and surface a raw `atob` error
        // instead of the friendly row message.
        let html = '';
        let selections: Record<SelectionFormat, string> | undefined;
        try {
          html = await unpackText(session.capture.html);
        } catch (err) {
          // Handled: surfaced to the user on the Save HTML row.
          console.info('[SeeWhatISee] HTML decompress failed:', err);
          session.capture.html = '';
          // Phrased to read correctly after the page's
          // "Unable to capture HTML contents: " prefix.
          session.capture.htmlError =
            `the stored copy could not be decompressed.\n${CAPTURE_DIRECTLY_HINT}`;
          await saveDetailsSession(tabId, session);
        }
        // Same degradation as HTML: a corrupt selection bundle costs
        // the selection rows, not the whole capture.
        const storedSelections = session.capture.selections;
        if (storedSelections) {
          try {
            selections = {
              html: await unpackText(storedSelections.html),
              text: await unpackText(storedSelections.text),
              markdown: await unpackText(storedSelections.markdown),
            };
          } catch (err) {
            // Handled: surfaced on the Save selection rows.
            console.info('[SeeWhatISee] selection decompress failed:', err);
            delete session.capture.selections;
            // Worded distinctly from the HTML message on purpose:
            // the page suppresses the selection icon when the two
            // error strings match, and `DecompressionStream` being
            // unavailable throws for both bodies at once — identical
            // wording would hide this row's icon in exactly the case
            // it's needed.
            session.capture.selectionError =
              `the stored selection could not be decompressed.\n${CAPTURE_DIRECTLY_HINT}`;
            await saveDetailsSession(tabId, session);
          }
        }
        sendResponse({
          screenshotDataUrl: session.capture.screenshotDataUrl,
          // Only a reopened capture has these. The page ORs them into
          // what it reports at save time, so the new record keeps
          // saying what the loaded pixels carry.
          bakedScreenshotFlags: session.capture.bakedScreenshotFlags,
          screenshotUnavailable: session.capture.screenshotUnavailable,
          selectionFormatsUnavailable: session.capture.selectionFormatsUnavailable,
          html,
          selections,
          url: session.capture.url,
          title: session.capture.title,
          htmlError: session.capture.htmlError,
          selectionError: session.capture.selectionError,
          screenshotError: session.capture.screenshotError,
          // Image-context flag the page reads to disable Save HTML
          // quietly (no error icon — the absence is intentional, not
          // a failure).
          htmlUnavailable: session.capture.htmlUnavailable,
          imageUrl: session.capture.imageUrl,
          capturePageDefaults,
          // Restore-last-capture: forward the UI state pushed by the
          // previous tab so the new page can rehydrate prompt /
          // checkbox / drawing state on top of the defaults. Absent
          // on a normal capture-page open — only the restore path
          // builds a session with this field set.
          restoreUiState: session.uiState,
        });
      }).catch((err) => {
        // Unlike the sibling handlers (which surface a structured
        // `{ error }` the page renders inline), this fetch just needs
        // *a* reply: an unanswered sendResponse leaves the page hung on
        // its initial getDetailsData round-trip. `undefined` is the same
        // payload the lost-session branch sends, so the page falls back
        // to its blank state. Log at error level (not info): an
        // unexpected session/defaults failure is a genuine bug, and
        // without catching it the rejection used to bubble onto the
        // chrome://extensions Errors page — catching it to respond would
        // otherwise hide that signal.
        console.error('[SeeWhatISee] getDetailsData failed:', err);
        sendResponse(undefined);
      });
      return true;
    }

    if (msg.action === 'ensureDownloaded') {
      void inSessionOrder(tabId, async () => {
        try {
          let path: string;
          if (msg.kind === 'screenshot') {
            path = await ensureScreenshotDownloaded(
              tabId,
              msg.editVersion ?? 0,
              msg.screenshotOverride,
            );
          } else if (msg.kind === 'html') {
            path = await ensureHtmlDownloaded(tabId);
          } else {
            const format = WIRE_TO_SELECTION_FORMAT[msg.kind];
            if (!format) {
              throw new Error(`Unknown ensureDownloaded kind: ${String(msg.kind)}`);
            }
            path = await ensureSelectionDownloaded(tabId, format);
          }
          sendResponse({ path });
        } catch (err) {
          sendResponse({ error: err instanceof Error ? err.message : String(err) });
        }
      });
      return true;
    }

    if (msg.action === 'updateArtifact') {
      void inSessionOrder(tabId, async () => {
        try {
          const session = await requireDetailsSession(tabId);
          // Compress the edit-save, and refuse it up-front if it's
          // over-cap even compressed. Without this, the bytes would
          // land on the in-memory capture and the next
          // `chrome.storage.session.set` would either succeed
          // (silently consuming most of the session quota) or fail
          // with a generic "values were not stored."
          // Guard before gzipping: `applyArtifactEdit` refuses a
          // selection edit on a session that never scraped one, and
          // there's no reason to spend a multi-MB compress pass on a
          // body we're about to reject.
          if (msg.kind !== 'html' && !session.capture.selections) {
            throw new Error('Cannot edit selection: no selection was captured');
          }
          const packed = await packTextForStorage(
            msg.value,
            msg.kind === 'html' ? htmlStoredCapBytes : selectionStoredCapBytes,
          );
          if (packed.error !== undefined) {
            sendResponse({ error: packed.error });
            return;
          }
          if (msg.kind !== 'html') {
            // A selection format is capped as part of its bundle, so
            // the edited body has to be weighed against what the
            // other two already cost — otherwise three separately-
            // legal edits could sum past the cap.
            const tooBig = selectionBundleOverflow(session, msg.kind, packed.storedBytes);
            if (tooBig) {
              sendResponse({ error: tooBig });
              return;
            }
          }
          const value: MaybePackedText = packed.value;
          applyArtifactEdit(session, msg.kind, value);
          await saveDetailsSession(tabId, session);
          sendResponse({ ok: true });
        } catch (err) {
          sendResponse({ error: err instanceof Error ? err.message : String(err) });
        }
      });
      return true;
    }

    if (msg.action === 'saveDetails') {
      // The Capture page is alive and has a status slot — surface
      // failures there rather than opening another error tab. This
      // handler therefore does NOT go through `runWithErrorReporting`:
      // the page is the right error sink because it can show the
      // message in context next to the buttons that produced it.
      //
      // On failure we also keep the page open regardless of
      // `closeAfter` — the user needs the preview as a recovery
      // surface and should be able to read the error before
      // dismissing.
      void inSessionOrder(tabId, async () => {
        try {
          // Pre-flight session read just to confirm the page has
          // something to save against and to capture the openerTabId
          // for the close path. The post-save `saved.<x>` writes
          // re-load the session so they pick up the changes
          // the ensure*Downloaded helpers write to it.
          const session = await requireDetailsSession(tabId);
          // Each artifact runs through the same `ensure…Downloaded`
          // helper as the Copy buttons. Files the user already
          // pre-downloaded via Copy (with the same `editVersion`
          // for screenshots) hit the cache and are not re-written.
          // The helpers also re-pin the artifact filename via
          // `rebumpFilenameIfLocked` so a save after a previous
          // capture+edit lands at a fresh `-N` name rather than
          // overwriting the locked file.
          if (msg.screenshot) {
            await ensureScreenshotDownloaded(
              tabId,
              msg.editVersion ?? 0,
              msg.screenshotOverride,
            );
          }
          if (msg.html) {
            await ensureHtmlDownloaded(tabId);
          }
          if (msg.selectionFormat) {
            await ensureSelectionDownloaded(tabId, msg.selectionFormat);
          }
          // Re-load after the ensure*Downloaded calls so we pass
          // their (possibly bumped or extension-rewritten) filenames
          // to recordDetailedCapture. The local `session` captured at
          // the top of this handler is otherwise stale — both the
          // multi-capture bump and the screenshot extension rewrite
          // mutate `capture.<x>Filename` in place.
          const postEnsure = await requireDetailsSession(tabId);
          const logged = await recordDetailedCapture({
            capture: postEnsure.capture,
            includeScreenshot: msg.screenshot,
            includeHtml: msg.html,
            selectionFormat: msg.selectionFormat ?? undefined,
            prompt: msg.prompt,
            hasHighlights: msg.highlights,
            hasRedactions: msg.hasRedactions,
            isCropped: msg.isCropped,
            skipInWatcher: msg.skipInWatcher === true,
            htmlEdited: postEnsure.htmlEdited,
            // Only the chosen selection format's edit flag matters
            // for the log record — edits to other formats stay on
            // disk but never land in `log.json` because they
            // weren't picked for save.
            selectionEdited:
              msg.selectionFormat !== null
                ? postEnsure.selectionEdited?.[msg.selectionFormat] === true
                : undefined,
          });
          // Lock each saved artifact: snapshot the bumpIndex +
          // revision the file was written under, so the next save
          // can tell whether to reuse the same on-disk file
          // (revision unchanged → same bumpIndex) or bump
          // `bumpIndex + 1` (revision diverged). The bumpIndex
          // carried forward is whatever produced the *current*
          // capture.<x>Filename — either the previous save's index
          // (when nothing changed since the last save) or that +1
          // (when the user edited and the rebump fired).
          const postSave = await requireDetailsSession(tabId);
          // Identity of the row this session just wrote, so a later
          // Restore can be offered from that row on the History page.
          // Overwritten on every save: the newest record is the one
          // a restored session would re-save against.
          postSave.logKey = serializeRecord(logged);
          postSave.saved = postSave.saved ?? {};
          // A save that wrote a *reopened* artifact's original file
          // takes no lock. The lock exists to bump a `-N` off
          // `bases.<x>`, and this file isn't from that series — locking
          // it would make the first edit land at `<newBase>-1` with no
          // `<newBase>` beside it. The reopen entry already pins the
          // filename for as long as the revision holds, and the edit
          // that breaks it moves the save to `bases.<x>` cleanly.
          const stillReopened = (
            entry: { revision: number } | undefined,
            rev: number,
          ): boolean => entry !== undefined && entry.revision === rev;
          if (msg.screenshot) {
            const rev = msg.editVersion ?? 0;
            if (!stillReopened(postSave.reopened?.screenshot, rev)) {
              postSave.saved.screenshot = {
                bumpIndex: nextBumpIndex(postSave.saved.screenshot, rev),
                revision: rev,
              };
            }
          }
          if (msg.html) {
            const rev = postSave.revisions?.html ?? 0;
            if (!stillReopened(postSave.reopened?.contents, rev)) {
              postSave.saved.html = {
                bumpIndex: nextBumpIndex(postSave.saved.html, rev),
                revision: rev,
              };
            }
          }
          if (msg.selectionFormat && postSave.capture.selectionFilenames) {
            const fmt = msg.selectionFormat;
            const rev = postSave.revisions?.selection?.[fmt] ?? 0;
            if (!stillReopened(postSave.reopened?.selections?.[fmt], rev)) {
              postSave.saved.selections = {
                ...(postSave.saved.selections ?? {}),
                [fmt]: {
                  bumpIndex: nextBumpIndex(postSave.saved.selections?.[fmt], rev),
                  revision: rev,
                },
              };
            }
          }
          await saveDetailsSession(tabId, postSave);
          sendResponse({ ok: true });
          if (msg.closeAfter !== false) {
            // Closing path: promote the session to `lastCapture` so
            // the user can restore from the More-submenu entry, then
            // drop the per-tab session storage. The `tabs.onRemoved`
            // safety-net listener fires too, but by then the session
            // is gone so its promote is a no-op — we do the work here
            // so the promote runs against the freshest session
            // (including any `saved.*` bump locks just written above).
            await promoteSessionToLastCapture(tabId);
            await chrome.storage.session.remove(detailsStorageKey(tabId));
            await closeCapturePageTab(tabId, session.openerTabId, true);
          }
          // Stay-open path (shift-click): keep the session intact so
          // the user can iterate / retake / re-save. Filename
          // `saved` snapshots above ensure subsequent saves don't
          // trample the on-disk file we just locked.
        } catch (err) {
          sendResponse({
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          });
          // Don't toolbar-report — the page surfaced the error in
          // its status slot. Don't close even when `closeAfter` was
          // set — the user keeps the page as a recovery surface
          // (Copy / Download buttons are still there) and to read
          // the error without it disappearing. Don't drop the
          // session either — the user might fix the offending
          // artifact and try again.
        }
      });
      return true;
    }

    if (msg.action === 'initializeUploadSession') {
      void inSessionOrder(tabId, async () => {
        try {
          const { dataUrl, filename, mimeType } = msg;
          const now = new Date();
          const ts = compactTimestamp(now);
          // `file:///<encoded>` is a real `file://` URL with the
          // filename as its single (encoded) path segment. The path
          // is fabricated — we don't know the user's on-disk
          // location — but encoding makes it a well-formed URL so
          // downstream `new URL(...)` consumers don't blow up on
          // spaces / `#` / `?` in the filename. Reusing the same
          // encoded form for `imageExtensionFor` lets its URL-suffix
          // fallback catch types not in its MIME table (e.g.
          // `image/heic`). The separate `imageUrl` field is unset:
          // the file *is* the source, already named in `url`.
          const url = `file:///${encodeURIComponent(filename)}`;
          const ext = imageExtensionFor(mimeType, url);
          const capture: InMemoryCapture = {
            screenshotDataUrl: dataUrl,
            html: '',
            url,
            // Generic title — the filename is already visible in the
            // URL row, so use a descriptive label instead of
            // repeating it.
            title: 'Uploaded image',
            timestamp: now.toISOString(),
            screenshotFilename: `screenshot-${ts}.${ext}`,
            screenshotOriginalExt: ext,
            contentsFilename: `contents-${ts}.html`,
            htmlUnavailable: true,
            // Pick the imageFlow defaults branch — without this the
            // user's `withoutSelection.screenshot=false` pref would
            // silently leave the upload's screenshot unchecked and
            // Capture would write nothing.
            useImageFlowDefaults: true,
          };
          // Pin the un-bumped artifact filenames the same way
          // `openCapturePageWithSession` does for toolbar / image-
          // right-click flows. Without this, the multi-capture bump
          // strategy in `rebumpFilenameIfLocked` falls back to
          // `getCurrentFilename` for the base — so each edited re-save
          // splices `-N` into the *already-bumped* name, producing
          // stacked suffixes (`…-1-1-2-3.png`) instead of a counter.
          // `openerTabId` is intentionally not set here, even though
          // `openCapturePageWithSession` does. The upload session is
          // created from the page side after the user picks a file,
          // long after `openUploadCapturePage` opened the tab — the
          // SW no longer has a handle to the original opener (Chrome
          // wired `openerTabId` natively at `tabs.create` time, but
          // that field is stripped on SW restart and the page never
          // sees it). Practical impact: focus-return on Capture-page
          // close falls back to the active tab. Acceptable tradeoff;
          // adding it would require keying opener-by-tab-id state
          // somewhere `initializeUploadSession` could look it up.
          const session: DetailsSession = {
            capture,
            bases: {
              screenshot: capture.screenshotFilename,
              contents: capture.contentsFilename,
            },
          };
          // A new Capture-page session is about to land. Drop any
          // saved last-capture for quota relief (single slot,
          // low-priority) — same policy as `openCapturePageWithSession`.
          await clearLastCapture();
          // Pre-flight quota check before the actual `set`. Large
          // user uploads (full-resolution photos) can exceed the
          // 10 MiB session-storage cap by themselves. A pre-check
          // lets us surface "Capture is too large" with the actual
          // per-artifact sizes rather than the runtime's bare
          // quota-exceeded string, which doesn't tell the user what
          // to do.
          const room = await checkSessionStorageRoom(
            detailsStorageKey(tabId),
            session,
          );
          if (!room.ok) {
            sendResponse({
              error: formatQuotaError('capture', room, captureBreakdown(capture)),
            });
            return;
          }
          await saveDetailsSession(tabId, session);
          sendResponse({ ok: true });
        } catch (err) {
          // Catch-all for anything that slipped past the pre-flight
          // check (e.g. a quota race with the Ask flow writing into
          // the same area, or a non-quota storage error). Strip the
          // trailing "Values were not stored." Chrome appends to its
          // quota message — the first sentence already implies it.
          let msgText = err instanceof Error ? err.message : String(err);
          msgText = msgText.replace(/\.?\s*Values were not stored\.?\s*$/, '');
          sendResponse({ error: msgText });
        }
      });
      return true;
    }

    if (msg.action === 'pushUiState') {
      void inSessionOrder(tabId, async () => {
        // Merge the page's UI state into the per-tab session so any
        // later close path can promote the latest values to
        // `lastCapture`. Missing session is a benign race (page
        // closed mid-push) — drop silently.
        const session = await loadDetailsSession(tabId);
        if (session) {
          session.uiState = { ...(session.uiState ?? {}), ...msg.ui };
          try {
            await saveDetailsSession(tabId, session);
          } catch {
            // Quota race on push — expected; the next push retries
            // the merge. Not worth a warn (would pollute
            // chrome://extensions for normal behaviour).
          }
        }
        // Always respond so the page can `await` this push and know
        // the SW finished before sending the follow-up message
        // (`saveDetails` / `askAi`). `askAi` doesn't go through
        // `inSessionOrder`, so nothing else makes it wait.
        sendResponse({});
      });
      return true;
    }

    if (msg.action === 'copyAnnotations') {
      void (async () => {
        // Validate here rather than trusting the sender: this slot is
        // read by *other* Capture pages, and a malformed record would
        // turn into a broken paste on a page the user can't connect
        // to the copy. The page builds the payload from live state so
        // a rejection means a bug, not user error — hence no error
        // surface, just a refusal to store.
        if (!isUsableAnnotationTransfer(msg.payload)) {
          sendResponse({ ok: false });
          return;
        }
        try {
          await setAnnotationClipboard(msg.payload);
          sendResponse({ ok: true });
        } catch {
          // Session-storage quota — vanishingly unlikely for a
          // geometry-only payload, but the caller shows a status
          // message on `ok: false` rather than silently doing nothing.
          sendResponse({ ok: false });
        }
      })();
      return true;
    }

    if (msg.action === 'getTransferableAnnotations') {
      void (async () => {
        // Validate the slot name rather than letting the resolver's
        // ternary treat anything non-'clipboard' as 'lastCapture' —
        // the sibling `copyAnnotations` handler checks its untrusted
        // field too, and a typo'd source should read as empty rather
        // than silently answering from the other slot.
        if (msg.source !== 'clipboard' && msg.source !== 'lastCapture') {
          sendResponse({ payload: null });
          return;
        }
        const payload = await getTransferableAnnotations(msg.source);
        // `null`, not `undefined`: `sendResponse(undefined)` and a
        // dropped channel are indistinguishable on the page side.
        sendResponse({ payload: payload ?? null });
      })();
      return true;
    }

    if (msg.action === 'closeCapturePage') {
      void inSessionOrder(tabId, async () => {
        const key = detailsStorageKey(tabId);
        // Promote the session to `lastCapture` for restore, then drop
        // the per-tab session storage — same lifecycle as the
        // saveDetails close path. Skipped silently if the entry's
        // already gone.
        await promoteSessionToLastCapture(tabId);
        await chrome.storage.session.remove(key);
        // `focusOpener: false` — this path fires only after Ask
        // ctrl-click, by which point `sendToAi` has already focused
        // the destination provider tab. Re-activating the opener
        // here would steal focus back to the original screenshot
        // tab and the user would lose sight of the answer landing.
        // The opener id is therefore unused, which is why this
        // handler skips the session lookup the saveDetails path
        // does for it.
        await closeCapturePageTab(tabId, undefined, false);
      });
      return false;
    }

    return false;
  });

  // If the user closes a Capture page tab manually (without clicking
  // Capture), promote the session to `lastCapture` for restore, then
  // drop its stashed data so session storage doesn't grow until the
  // browser restarts. The Capture / Ask close paths above already
  // promote + remove explicitly so they don't depend on this
  // listener — it's the safety net for manual-close cases.
  chrome.tabs.onRemoved.addListener((tabId) => {
    void inSessionOrder(tabId, async () => {
      await promoteSessionToLastCapture(tabId);
      await chrome.storage.session.remove(detailsStorageKey(tabId));
    });
  });
}
