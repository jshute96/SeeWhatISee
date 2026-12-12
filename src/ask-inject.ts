// Runtime injected into the AI provider's tab (currently claude.ai)
// to attach files, fill the prompt, and optionally submit.
//
// Loaded by `chrome.scripting.executeScript({ files: ['ask-inject.js'], world: 'MAIN' })`.
// The IIFE installs a postMessage bridge listener; the
// ISOLATED-world widget then drives one operation at a time
// (`attachFile`, `typePrompt`, `clickSubmit`) over that bridge. Must
// be a plain (non-module) script — no imports/exports — because
// executeScript runs files as classic content scripts. Selectors are
// passed in as data; site-specific logic stays out of this file.
//
// Lives in MAIN world so we can dispatch events the React-based
// composer expects to see (input/beforeinput on its ProseMirror,
// change on the hidden file input). The isolated world doesn't
// share React's state so synthesized events would be ignored.

(() => {
  interface AskSelectors {
    preFileInputClicks?: string[];
    fileInput: string[];
    textInput: string[];
    submitButton: string[];
    attachmentPreview?: string[];
    notReadyForFiles?: string;
  }

  // Hard wait used by autoSubmit: the AI's submit button stays
  // disabled while uploads are processing, so its enable state is
  // the authoritative signal that everything's ready.
  const SUBMIT_ENABLE_TIMEOUT_MS = 30000;
  // Settle pause between attaching files and typing the prompt.
  // claude.ai sometimes resets the composer briefly while it
  // ingests the upload — typing during that window can drop
  // characters. This is also our only "files have been accepted"
  // signal in the no-autoSubmit path; for autoSubmit the longer
  // submit-enable poll picks up where this leaves off.
  const FILE_SETTLE_DELAY_MS = 1500;
  // After the settle, wait this long for `attachmentPreview` chips
  // to appear before declaring the upload rejected. Only consulted
  // when the provider opts in via `selectors.attachmentPreview`.
  // Sized to cover slow networks while staying well under the
  // submit-enable budget.
  const PREVIEW_CONFIRM_TIMEOUT_MS = 8000;
  // Budget for the WHOLE `preFileInputClicks` chain, not per
  // selector — a provider that grows a third step can't quietly
  // multiply its way past the widget's per-op bridge timeout.
  // That shape is the point; the number is secondary.
  //
  // Keep it tight. Gemini is the only provider that uses the chain
  // and its menu items land in ~1.5 s, so 15 s is already 10x
  // headroom — and every second here is a second the user watches
  // a spinner when the menu is genuinely wedged, since the widget's
  // `attachFile` bridge timeout has to clear this value.
  const PRE_CLICK_CHAIN_TIMEOUT_MS = 15000;
  // How long to wait for `notReadyForFiles` to stop matching. ChatGPT
  // takes about 1 s. After this, try anyway, in case the site changed
  // what the selector matches.
  const READY_FOR_FILES_TIMEOUT_MS = 5000;
  const POLL_INTERVAL_MS = 150;

  // Test-only tuning hook. If the target page sets
  // `window.__seeWhatISeeAskTuning` before the runtime is invoked,
  // those values override the defaults — the e2e fake-Claude
  // fixture uses this to skip the prod-side settle delays (the
  // fake page processes events synchronously, so the real-Claude
  // timings would just slow the suite down). Production claude.ai
  // never sets the global, so the production timings stand.
  interface AskTuning {
    fileSettleMs?: number;
    previewConfirmTimeoutMs?: number;
    readyForFilesTimeoutMs?: number;
  }
  function tuning(): AskTuning {
    return (
      (window as unknown as { __seeWhatISeeAskTuning?: AskTuning })
        .__seeWhatISeeAskTuning ?? {}
    );
  }

  // Console logger for diagnosing weird behavior on AI sites. Every
  // step of the Ask flow logs through here so a user looking at the
  // AI tab's DevTools console can see exactly what we did, which
  // selector matched, and where (if anywhere) we got stuck. Cheap to
  // leave on — these are infrequent, user-initiated calls.
  //
  // Both helpers go through `console.log` deliberately. Even though
  // we run in MAIN world via `chrome.scripting.executeScript`, Chrome
  // attributes console output back to the extension and `console.warn`
  // shows up on chrome://extensions as a warning. Failures here are
  // already caught and reported back over the bridge as
  // `{ok: false, error}`, so there's nothing for the user to act on
  // at the extensions page — the warn-level signal was just noise.
  // `[warn]` in the message keeps the bad-path lines visually
  // distinct in DevTools.
  function log(...args: unknown[]): void {
    console.log('[SeeWhatISee Ask]', ...args);
  }
  function logWarn(...args: unknown[]): void {
    console.log('[SeeWhatISee Ask] [warn]', ...args);
  }

  function findRanked<T extends Element = HTMLElement>(
    role: string,
    selectors: string[],
  ): T | null {
    for (const sel of selectors) {
      const el = document.querySelector<T>(sel);
      if (el) {
        log(`${role}: matched`, sel);
        return el;
      }
    }
    logWarn(`${role}: no selector matched`, selectors);
    return null;
  }

  function delay(ms: number): Promise<void> {
    return new Promise((r) => setTimeout(r, ms));
  }

  // Poll for a single CSS selector to appear within `timeoutMs`.
  // Used by the preFileInputClicks flow where each click may render
  // the next click target asynchronously (Gemini opens a menu, then
  // the menu animation populates buttons).
  async function waitForSelector<T extends Element = HTMLElement>(
    selector: string,
    timeoutMs: number,
  ): Promise<T | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const el = document.querySelector<T>(selector);
      if (el) return el;
      await delay(POLL_INTERVAL_MS);
    }
    return null;
  }

  // Like findRanked, but polls until *some* selector matches and
  // returns the LAST element matching that selector (not the first).
  // Used by attachFiles after preFileInputClicks when the file input
  // is created asynchronously by the provider's upload-menu flow:
  // a stale input from a previous call may still be in the DOM, but
  // the freshly-created one is appended after it, so the last match
  // is the one we want. For Claude this path isn't used (preClicks
  // is empty and there's only one input anyway).
  async function waitForRankedLast<T extends Element = HTMLElement>(
    role: string,
    selectors: string[],
    timeoutMs: number,
  ): Promise<T | null> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      for (const sel of selectors) {
        const els = document.querySelectorAll<T>(sel);
        if (els.length > 0) {
          log(`${role}: matched`, sel, `(picking last of ${els.length})`);
          return els[els.length - 1];
        }
      }
      await delay(POLL_INTERVAL_MS);
    }
    logWarn(`${role}: no selector matched within ${timeoutMs}ms`, selectors);
    return null;
  }

  function dataUrlToFile(dataUrl: string, filename: string, mime: string): File {
    // Hand-decode to avoid going through fetch() — claude.ai's CSP can
    // intercept fetch() of data: URLs in some cases.
    const comma = dataUrl.indexOf(',');
    if (comma < 0) throw new Error('Malformed data URL');
    const meta = dataUrl.slice(0, comma);
    const body = dataUrl.slice(comma + 1);
    const isB64 = /;base64$/i.test(meta);
    let bytes: Uint8Array;
    if (isB64) {
      const bin = atob(body);
      bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    } else {
      bytes = new TextEncoder().encode(decodeURIComponent(body));
    }
    return new File([bytes as BlobPart], filename, { type: mime });
  }

  function textToFile(text: string, filename: string, mime: string): File {
    const bytes = new TextEncoder().encode(text);
    return new File([bytes as BlobPart], filename, { type: mime });
  }

  /**
   * Count `attachmentPreview` matches across the selector list. Each
   * matching DOM node is one chip — we sum across selectors so a
   * provider can list both image-thumb and file-pill selectors and
   * have them tally together. Returns 0 when the field is undefined
   * or empty (the verification step then short-circuits).
   */
  function countPreviews(selectors: string[] | undefined): number {
    if (!selectors || selectors.length === 0) return 0;
    let total = 0;
    for (const sel of selectors) {
      total += document.querySelectorAll(sel).length;
    }
    return total;
  }

  // Watch observer installed by `clearComposer`. Wide-scope
  // (attached to `document.documentElement`) so a composer that
  // hasn't mounted yet at clearComposer time is still caught when
  // it appears, and so a composer remount doesn't orphan the
  // observer. Stays alive across the entire run and into the
  // post-run idle window, disconnecting only when the user types,
  // clicks or drops something in the page. See `docs/ask-on-web.md`
  // for why this exists — it's a workaround for sites that restore
  // unsent drafts, which ChatGPT can do for several seconds after the
  // page is "ready."
  //
  // The `typePrompt` op disconnects the observer at entry so it
  // doesn't fight our own writes. `attachFiles` does NOT
  // disconnect: its mutations on the file input and chip-container
  // DO fire the (wide-scope) observer callback, but the callback's
  // "is the composer's textContent empty?" early-return short-
  // circuits since attach doesn't put any text in the composer.
  let watchObserver: MutationObserver | null = null;
  // Events that show the user is taking over. `drop` is for text dragged
  // in from another window.
  const USER_INPUT_EVENTS = ['keydown', 'pointerdown', 'drop'];
  let watchUserListener: ((ev: Event) => void) | null = null;

  function disconnectWatchObserver(reason: string): void {
    if (watchObserver) {
      watchObserver.disconnect();
      watchObserver = null;
      log(`clearComposer: watch observer disconnected (${reason})`);
    }
    if (watchUserListener) {
      for (const type of USER_INPUT_EVENTS) {
        document.removeEventListener(type, watchUserListener, true);
      }
      watchUserListener = null;
    }
  }

  /** Wipe `input` in place. Returns true on success.
   *  Uses `execCommand('selectAll'+'delete')` for the same reason
   *  `insertTextLine` uses `execCommand('insertText')`: it's the only
   *  synthetic edit that reliably round-trips through ProseMirror's
   *  input pipeline so the editor model and the DOM stay in sync.
   *  Falls back to a Range-based selection + `deleteContentBackward`
   *  InputEvent for the day execCommand stops working. */
  function clearComposerNow(input: HTMLElement): boolean {
    const before = input.textContent ?? '';
    if (!before.trim()) return true;
    input.focus();
    let cleared = false;
    try {
      document.execCommand('selectAll');
      cleared = document.execCommand('delete');
    } catch {
      cleared = false;
    }
    if (cleared && !(input.textContent ?? '').trim()) return true;
    logWarn('clearComposerNow: execCommand path failed, using Range/InputEvent fallback');
    const range = document.createRange();
    range.selectNodeContents(input);
    const sel = window.getSelection();
    if (sel) {
      sel.removeAllRanges();
      sel.addRange(range);
    }
    input.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'deleteContentBackward',
      }),
    );
    input.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'deleteContentBackward',
      }),
    );
    return !(input.textContent ?? '').trim();
  }

  /** Find the composer without the diagnostic logging `findRanked`
   *  does. Hot-path helper for the persistent observer's callback,
   *  which can fire many times per second during page hydration —
   *  we don't want each fire to spam the console with a "matched"
   *  line. */
  function findComposerSilent(selectors: string[]): HTMLElement | null {
    for (const sel of selectors) {
      const el = document.querySelector<HTMLElement>(sel);
      if (el) return el;
    }
    return null;
  }

  /** Wipe the composer (best-effort) and install a wide-scope
   *  MutationObserver that re-wipes any text that re-appears, until
   *  the user first types, clicks or drops something in the page.
   *
   *  Only called for providers that opted in via
   *  {@link AskProvider.clearComposerOnEntry} — today that's
   *  ChatGPT and Gemini, which restore unsent drafts.
   *  See `docs/ask-on-web.md` for the user-visible bug this exists
   *  to suppress. */
  async function clearComposer(selectors: AskSelectors): Promise<void> {
    // Tear down any prior observer first — a re-Ask into the same tab
    // would otherwise stack a second observer on top of the first.
    disconnectWatchObserver('re-entering clearComposer');

    // Best-effort immediate clear when the composer is already
    // present. If it isn't, the observer below catches the first
    // mutation that brings it into the DOM and clears it then.
    const initialInput = findRanked<HTMLElement>(
      'textInput',
      selectors.textInput,
    );
    if (initialInput) {
      const ok = clearComposerNow(initialInput);
      log(`clearComposer: initial clear ${ok ? 'succeeded' : 'failed'}`, {
        remaining: (initialInput.textContent ?? '').length,
      });
    } else {
      log(
        'clearComposer: composer not present yet — observer will pick it up',
      );
    }

    // Wide-scope observer on `document.documentElement`: fires on
    // every DOM mutation on the page. On each fire we re-find the
    // composer (handles composer-not-mounted-yet AND remounts that
    // would orphan an element-bound observer) and clear it if it's
    // non-empty. Each callback is a cheap `querySelector` +
    // textContent read; we only execCommand when there's actually
    // text to remove.
    watchObserver = new MutationObserver(() => {
      const input = findComposerSilent(selectors.textInput);
      if (!input) return;
      if (!(input.textContent ?? '').trim()) return;
      log('clearComposer: observed text in composer — clearing');
      clearComposerNow(input);
    });
    watchObserver.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    // Stop once the user does something in the page, so that text they
    // enter isn't wiped. A click counts because it can lead to text
    // without a keystroke, from a context-menu paste or a dictation
    // button. Our own edits and clicks, and the site's re-renders, don't
    // produce trusted events. Listening on `document` (capture phase)
    // works even if the composer isn't focused yet.
    watchUserListener = (ev: Event): void => {
      if (!ev.isTrusted) return;
      disconnectWatchObserver(`user ${ev.type}`);
    };
    for (const type of USER_INPUT_EVENTS) {
      document.addEventListener(type, watchUserListener, true);
    }
    log('clearComposer: wide-scope watch observer installed');
  }

  async function attachFiles(
    files: File[],
    selectors: AskSelectors,
  ): Promise<void> {
    // NOTE: we intentionally do NOT disconnect the clearComposer
    // watch observer here. attachFile mutates the FILE INPUT
    // element and the chip-container; the (wide-scope) observer
    // does fire on those mutations, but its callback re-checks the
    // composer's textContent and early-returns when empty — and
    // attach doesn't put any text in the composer, so the firing
    // is harmless. Keeping the observer alive across attachFile is
    // what protects the image-only flow (no typePrompt) against a
    // late draft restore — observed on ChatGPT, where the draft is
    // re-rendered from cached React state some time after our
    // initial clear, sometimes after the run is "done."
    log(
      `attachFiles: ${files.length} file(s)`,
      files.map((f) => `${f.name} (${f.type}, ${f.size} bytes)`),
    );

    // Baseline preview count, taken BEFORE dispatching change so we
    // can verify that `files.length` new chips appeared (rather than
    // a total count, which would false-positive on leftover chips
    // from a previous Ask call into the same tab).
    const baselinePreviews = countPreviews(selectors.attachmentPreview);
    if (selectors.attachmentPreview?.length) {
      log(`attachFiles: baseline preview count = ${baselinePreviews}`);
    }

    // Some providers (Gemini today) don't expose a file input in
    // their initial DOM — it's added only after the user opens an
    // "Add files" menu and picks an item. The clicks that surface it
    // would normally fire `input.click()` and pop the OS file
    // picker; we override `HTMLInputElement.prototype.click` for
    // `type=file` inputs to a no-op for the duration so we can set
    // `.files` directly without ever showing the picker.
    //
    // attachFiles is single-shot — callers serialize via the bridge
    // (the widget's `runItems` and the live tests' per-op loop both
    // await each call before issuing the next), so origClick is
    // captured against an unpatched prototype every time. Don't
    // parallelize.
    const preClicks = selectors.preFileInputClicks ?? [];
    const origClick = HTMLInputElement.prototype.click;
    let input: HTMLInputElement | null;
    let didOverride = false;
    try {
      // Install the patch INSIDE the try so the matching restore is
      // lexically obvious — any future code added between install and
      // here can't bypass the finally.
      if (preClicks.length > 0) {
        HTMLInputElement.prototype.click = function (): void {
          if (this.type === 'file') {
            log('attachFiles: intercepted file-input click (suppressing native picker)');
            return;
          }
          return origClick.call(this);
        };
        didOverride = true;
      }

      const preClickDeadline = Date.now() + PRE_CLICK_CHAIN_TIMEOUT_MS;
      for (const sel of preClicks) {
        const remaining = Math.max(0, preClickDeadline - Date.now());
        const el = await waitForSelector<HTMLElement>(sel, remaining);
        if (!el) {
          throw new Error(`preFileInputClicks: selector did not appear: ${sel}`);
        }
        log('preFileInputClicks: clicking', sel);
        el.click();
        // Brief settle so the next selector (often part of a popup
        // menu) has a chance to render before we look for it.
        await delay(POLL_INTERVAL_MS);
      }

      // Poll for the file input — even providers without preClicks
      // can render their input lazily after navigation completes
      // (e.g. claude.ai/code mounts its composer a beat later than
      // claude.ai). Picks the LAST matching element on the page, so
      // a stale input from a previous Ask call (in the preClicks
      // flow) doesn't get reused. For providers where the input is
      // already in the initial DOM the first poll iteration matches
      // and the timeout never kicks in.
      input = await waitForRankedLast<HTMLInputElement>(
        'fileInput',
        selectors.fileInput,
        3000,
      );
      if (!input) throw new Error('Could not find the file-upload input');

      // Wait while the page isn't ready for files: the provider's
      // `notReadyForFiles` selector matches, or the file input is
      // disabled. Files set on a disabled input don't upload: ChatGPT
      // drops them without an error.
      // The disabled check picks the input the same way
      // `waitForRankedLast` does, since the page may replace `input`.
      const notReady = (): boolean => {
        if (
          selectors.notReadyForFiles &&
          document.querySelector(selectors.notReadyForFiles)
        ) {
          return true;
        }
        for (const sel of selectors.fileInput) {
          const els = document.querySelectorAll<HTMLInputElement>(sel);
          if (els.length > 0) return els[els.length - 1].disabled;
        }
        return false;
      };
      if (notReady()) {
        const start = Date.now();
        const timeout = tuning().readyForFilesTimeoutMs ?? READY_FOR_FILES_TIMEOUT_MS;
        while (notReady() && Date.now() - start < timeout) {
          await delay(POLL_INTERVAL_MS);
        }
        log(`attachFiles: waited ${Date.now() - start}ms for the page to accept files`);
        // Find the input again, in case the page replaced it while loading.
        input = await waitForRankedLast<HTMLInputElement>(
          'fileInput',
          selectors.fileInput,
          3000,
        );
        if (!input) throw new Error('Could not find the file-upload input');
        // An input that stays disabled means the site has turned off
        // uploads. ChatGPT does this when a free account reaches its
        // upload limit. The code lets the widget show a clear message.
        if (input.disabled) {
          throw Object.assign(
            new Error('The file-upload input is disabled.'),
            { code: 'uploadsDisabled' },
          );
        }
      }

      const dt = new DataTransfer();
      for (const f of files) dt.items.add(f);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      input.dispatchEvent(new Event('input', { bubbles: true }));
      log('attachFiles: dispatched change+input on file input');
    } finally {
      if (didOverride) HTMLInputElement.prototype.click = origClick;
    }

    // Settle delay protects the typing step from a transient
    // composer reset while the site ingests the upload.
    const settle = tuning().fileSettleMs ?? FILE_SETTLE_DELAY_MS;
    log(`attachFiles: settling for ${settle}ms`);
    await delay(settle);

    // Per-provider attachment-preview verification. Opt-in via
    // `selectors.attachmentPreview`: when defined, we poll for the
    // preview count to rise by `files.length` (i.e. one chip per
    // file we sent). The delta is what matters — counting against
    // a baseline tolerates any pre-existing chips from a previous
    // Ask call in the same tab and avoids false positives from
    // unrelated page chrome that happens to match the selectors.
    //
    // This catches the case where the destination ACCEPTED the
    // file-input dispatch but server-rejected the upload (e.g.
    // ChatGPT logged-out: image uploads work, others surface a
    // "File type must be one of …" toast). Without this check we'd
    // happily proceed to typing + submit and report success even
    // though the attachment never landed.
    if (selectors.attachmentPreview?.length && files.length > 0) {
      const expectedDelta = files.length;
      const expectedTotal = baselinePreviews + expectedDelta;
      const timeout = tuning().previewConfirmTimeoutMs ?? PREVIEW_CONFIRM_TIMEOUT_MS;
      const deadline = Date.now() + timeout;
      let last = countPreviews(selectors.attachmentPreview);
      while (last < expectedTotal && Date.now() < deadline) {
        await delay(POLL_INTERVAL_MS);
        last = countPreviews(selectors.attachmentPreview);
      }
      // Clamp negatives to 0: a destination that pruned older chips
      // during the settle leaves `last < baselinePreviews`, which is
      // still a "no new attachments accepted" outcome from the user's
      // perspective — not a count to display as a negative number.
      const seenDelta = Math.max(0, last - baselinePreviews);
      if (seenDelta < expectedDelta) {
        // Distinguish "selectors never matched anything" (probably
        // selector drift after a UI change on the destination) from
        // "some chips appeared but fewer than we sent" (the real
        // partial-reject signal). The first case shouldn't blame the
        // user for being logged out.
        //
        // The drift heuristic is intentionally asymmetric: it only
        // fires on a fresh tab where baseline is 0. If selectors drift
        // on a tab that already had leftover chips, this falls into
        // the "no attachments accepted" branch instead. That's the
        // common-case tradeoff — fresh tabs are the dominant pattern.
        if (last === 0 && baselinePreviews === 0) {
          throw new Error(
            `Could not verify attachment delivery. ` +
              `Check the conversation manually; the upload may have succeeded.`,
          );
        }
        throw new Error(
          seenDelta === 0
            ? `No attachments were accepted by the destination.`
            : `Only ${seenDelta} of ${expectedDelta} attachments were accepted by the destination.`,
        );
      }
      log(
        `attachFiles: confirmed ${seenDelta}/${expectedDelta} preview chip(s) appeared`,
      );
    }
  }

  async function typePrompt(
    text: string,
    selectors: AskSelectors,
  ): Promise<void> {
    // Hand-off from clearComposer's watch observer — opposite of
    // attachFiles. Our `execCommand('insertText')` calls below add
    // text to the composer's contenteditable, which is exactly
    // what the observer is configured to wipe. Disconnecting here
    // lets the prompt we type survive; the observer was already
    // earning its keep on whatever draft the site restored before now.
    disconnectWatchObserver('typePrompt entry');
    if (!text) {
      log('typePrompt: empty prompt, skipping');
      return;
    }
    // Note: a whitespace-only prompt (e.g. just "\n\n") never reaches
    // here — capture-page.ts trims the input in `buildAskPayload`,
    // which both suppresses auto-submit and short-circuits the
    // all-empty case ("Nothing to send — check at least one box or
    // type a prompt.").
    const input = findRanked<HTMLElement>('textInput', selectors.textInput);
    if (!input) throw new Error('Could not find the prompt input');
    input.focus();
    log('typePrompt: focused input, starting insertion', {
      length: text.length,
      lines: text.split('\n').length,
    });

    // ProseMirror (Claude's composer) interprets a `\n` passed to
    // insertText as an Enter keypress — which submits the message
    // mid-insertion. Split on newlines and insert a paragraph break
    // between segments instead. Paragraph breaks (not soft `<br>`)
    // are what's needed to preserve blank lines: the empty string
    // between two consecutive `\n`s in the split becomes its own
    // empty paragraph, which is exactly the user's intent.
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) insertParagraphBreak(input);
      if (lines[i]) insertTextLine(input, lines[i]);
    }
    log('typePrompt: insertion complete');
  }

  function insertTextLine(input: HTMLElement, line: string): void {
    // execCommand is deprecated but it's the only synthetic input that
    // reliably round-trips through ProseMirror's input rules. The
    // InputEvent fallback below covers the day Chrome retires it.
    let inserted = false;
    try {
      inserted = document.execCommand('insertText', false, line);
    } catch {
      inserted = false;
    }
    if (inserted) return;
    logWarn('insertTextLine: execCommand returned false, using InputEvent fallback');
    input.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertText',
        data: line,
      }),
    );
    input.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertText',
        data: line,
      }),
    );
  }

  function insertParagraphBreak(input: HTMLElement): void {
    // Real paragraph break (a new `<p>` block in the model), not a
    // soft `<br>` — the latter can be visually collapsed and won't
    // preserve blank lines as separate paragraphs. Critically, this
    // must NOT submit: `execCommand('insertParagraph')` arrives as
    // an `InputEvent` with `inputType: 'insertParagraph'`, which
    // bypasses the Enter-keydown handler Claude uses to submit.
    let ok = false;
    try {
      ok = document.execCommand('insertParagraph');
    } catch {
      ok = false;
    }
    if (ok) return;
    logWarn('insertParagraphBreak: execCommand returned false, using InputEvent fallback');
    // Fallback path: dispatch the same input event execCommand
    // would have. Still no keydown — same submit-bypass guarantee.
    input.dispatchEvent(
      new InputEvent('beforeinput', {
        bubbles: true,
        cancelable: true,
        inputType: 'insertParagraph',
      }),
    );
    input.dispatchEvent(
      new InputEvent('input', {
        bubbles: true,
        inputType: 'insertParagraph',
      }),
    );
  }

  async function clickSubmit(selectors: AskSelectors): Promise<void> {
    const start = Date.now();
    const deadline = start + SUBMIT_ENABLE_TIMEOUT_MS;
    log('clickSubmit: waiting for an enabled submit button to appear');
    let polls = 0;
    let logged = false;
    while (Date.now() < deadline) {
      const found = findEnabledSubmit(selectors.submitButton);
      if (found) {
        if (!logged) {
          log(
            `submitButton: matched ${found.selector}` +
              (found.matchCount > 1
                ? ` (picking first enabled of ${found.matchCount})`
                : ''),
          );
          logged = true;
        }
        log(`clickSubmit: firing click on submit after ${Date.now() - start}ms (${polls} poll(s))`);
        fireClick(found.btn);
        return;
      }
      polls++;
      await delay(POLL_INTERVAL_MS);
    }
    throw new Error('Submit button stayed disabled — uploads may still be processing');
  }

  /**
   * Find the FIRST submit button that's currently enabled.
   *
   * Claude Code renders TWO `aria-label="Send"` buttons in its
   * composer (one per mode), and only the active mode's button
   * enables once the prompt is non-empty. The naive
   * `document.querySelector(sel)` picks the first match in document
   * order — which is the dormant one — and clickSubmit then waits
   * forever for it to enable. By scanning all matches per selector
   * and returning the first enabled one we tolerate that layout.
   *
   * Selectors are walked in declaration order so a page-specific
   * selector (e.g. `aria-label="Send Message"`) still wins over a
   * looser fallback when both happen to match. Returns `null` while
   * no enabled match exists, letting the poll loop keep waiting.
   */
  function findEnabledSubmit(
    selectorList: string[],
  ): { btn: HTMLButtonElement; selector: string; matchCount: number } | null {
    for (const sel of selectorList) {
      const matches = document.querySelectorAll<HTMLButtonElement>(sel);
      for (const btn of Array.from(matches)) {
        if (!btn.disabled && btn.getAttribute('aria-disabled') !== 'true') {
          return { btn, selector: sel, matchCount: matches.length };
        }
      }
    }
    return null;
  }

  /**
   * Click a button with the full pointer-event sequence a real mouse
   * would generate. Plain `.click()` (or a bare `MouseEvent`) is
   * sometimes ignored by React handlers that listen for
   * `onPointerDown` / `onPointerUp` instead — Claude Code's send
   * button is one such case (it stays "ready" but never actually
   * dispatches the message). Firing pointerdown→pointerup→click in
   * order matches what an OS-level click does and exercises both
   * legacy mouse-event and modern pointer-event paths so both the
   * old composer (regular Claude) and the new one (Claude Code)
   * accept the synthetic gesture.
   */
  function fireClick(btn: HTMLButtonElement): void {
    const rect = btn.getBoundingClientRect();
    const clientX = rect.left + rect.width / 2;
    const clientY = rect.top + rect.height / 2;
    const pointerInit: PointerEventInit = {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      buttons: 1,
      clientX,
      clientY,
    };
    btn.dispatchEvent(new PointerEvent('pointerdown', pointerInit));
    btn.dispatchEvent(new MouseEvent('mousedown', { ...pointerInit, buttons: 1 }));
    btn.dispatchEvent(new PointerEvent('pointerup', { ...pointerInit, buttons: 0 }));
    btn.dispatchEvent(new MouseEvent('mouseup', { ...pointerInit, buttons: 0 }));
    btn.click();
  }

  // ─── postMessage bridge ──────────────────────────────────────────
  //
  // The ISOLATED-world widget drives the runtime one operation at a
  // time (`attachFile`, `typePrompt`, `clickSubmit`) so it can track
  // per-item status, retry failures, and skip the submit when an
  // earlier item failed. The live-test specs in `tests/e2e-live/`
  // drive the same bridge to exercise the same code path the widget
  // uses in production.
  //
  // Protocol — the caller posts:
  //   { swis: 'request', id, op, args }
  // and the bridge replies:
  //   { swis: 'response', id, ok: true,  result }
  //   { swis: 'response', id, ok: false, error: string }
  // Both sides filter on `ev.source === window` and the `swis` marker
  // so unrelated postMessages on the page don't collide.

  interface AttachmentInput {
    kind: 'image' | 'text';
    mimeType: string;
    filename: string;
    data: string;
  }

  function buildFile(att: AttachmentInput): File {
    if (att.kind === 'image') {
      return dataUrlToFile(att.data, att.filename, att.mimeType);
    }
    return textToFile(att.data, att.filename, att.mimeType);
  }

  // Bridge dispatcher. Each op throws on failure and the bridge
  // reports it as `ok: false`.
  async function dispatchOp(op: string, args: unknown): Promise<unknown> {
    if (op === 'clearComposer') {
      const a = args as { selectors: AskSelectors };
      await clearComposer(a.selectors);
      return null;
    }
    if (op === 'attachFile') {
      const a = args as { attachment: AttachmentInput; selectors: AskSelectors };
      await attachFiles([buildFile(a.attachment)], a.selectors);
      return null;
    }
    if (op === 'typePrompt') {
      const a = args as { text: string; selectors: AskSelectors };
      await typePrompt(a.text, a.selectors);
      return null;
    }
    if (op === 'clickSubmit') {
      const a = args as { selectors: AskSelectors };
      await clickSubmit(a.selectors);
      return null;
    }
    throw new Error(`Unknown op: ${op}`);
  }

  interface BridgeRequest {
    swis: 'request';
    id: string;
    op: string;
    args: unknown;
  }

  // Idempotent install — a re-injection of `ask-inject.js` (e.g. if
  // the SW or widget re-mounts the runtime) must not double-register
  // the listener, or every request would be answered twice. The flag
  // lives on `window` so it survives across re-injections in the same
  // MAIN-world realm.
  const installed = (window as unknown as { __seeWhatISeeAskBridgeInstalled?: boolean })
    .__seeWhatISeeAskBridgeInstalled;
  if (!installed) {
    window.addEventListener('message', (ev: MessageEvent) => {
      if (ev.source !== window) return;
      const data = ev.data as BridgeRequest | undefined;
      if (!data || typeof data !== 'object' || data.swis !== 'request') return;
      const { id, op, args } = data;
      void dispatchOp(op, args).then(
        (result) => {
          window.postMessage(
            { swis: 'response', id, ok: true, result },
            '*',
          );
        },
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          const code = (err as { code?: string } | null)?.code;
          logWarn(`bridge op ${op} failed:`, message);
          window.postMessage(
            { swis: 'response', id, ok: false, error: message, code },
            '*',
          );
        },
      );
    });
    (window as unknown as { __seeWhatISeeAskBridgeInstalled?: boolean })
      .__seeWhatISeeAskBridgeInstalled = true;
    log('bridge installed');
  }
})();
