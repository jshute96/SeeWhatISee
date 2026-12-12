// ChatGPT-specific adapter for the Ask flow. Selectors target the
// chatgpt.com web UI:
//   - A hidden multi-file <input> (`#upload-files` in the older
//     layout) attached to the composer's "Add files" menu but already
//     present in the initial DOM, so we can skip a preFileInputClicks
//     chain.
//   - A ProseMirror contenteditable for the prompt body — same engine
//     Claude uses, so the existing typing pipeline is unchanged.
//   - A Send button with a stable data-testid.
//
// Each list is ordered most-specific → most-general. The runtime in
// `src/ask-inject.ts` is selector-driven and unchanged across
// providers — only this data file differs.

import type { AskProvider } from './providers.js';

export const chatgptProvider: AskProvider = {
  id: 'chatgpt',
  label: 'ChatGPT',
  urlPatterns: ['https://chatgpt.com/*', 'https://chat.openai.com/*'],
  // Pages on chatgpt.com that aren't a valid chat target. Same `*`-glob
  // grammar as the other adapters (see jsdoc on
  // AskProvider.excludeUrlPatterns).
  excludeUrlPatterns: [
    // Index of custom GPTs ("Explore GPTs"). Individual GPT pages
    // under `/g/<id>/...` ARE valid chat targets — don't exclude
    // those.
    'https://chatgpt.com/gpts*',
    'https://chatgpt.com/library*',
    'https://chatgpt.com/settings*',
    'https://chatgpt.com/pricing*',
    // Read-only public share viewer; no composer.
    'https://chatgpt.com/share/*',
  ],
  newTabUrl: 'https://chatgpt.com/',
  iconFilename: 'chatgpt.ico',
  enabled: true,
  // ChatGPT's composer rejects a third attachment outright (the
  // upload chip never appears and the runtime's preview-count
  // verification fails after the settle). Surfacing this as a
  // pre-send refusal lets the user uncheck a Save row up front
  // instead of seeing the injection fail mid-walk.
  maxAttachmentCount: 2,
  // ChatGPT re-injects unsent drafts from React state for some time
  // after the page is "ready" (logged-out test: ~3 s past
  // window.load; logged-in path appears to keep re-rendering longer).
  // Opt in to the runtime's persistent-watch draft-wipe — see the
  // field's jsdoc on `AskProvider`.
  clearComposerOnEntry: true,
  selectors: {
    fileInput: [
      // The "Add photos & files" entry in the plus-button menu drives
      // this input; it's already in the DOM at first paint, hidden
      // inside a `.hidden` wrapper.
      'input#upload-files',
      // The newer layout has no fixed ID. Its "Attach files" input is
      // the only one without an `accept` list; the ones beside it take
      // only photos and videos.
      'input[type="file"][multiple]:not([accept])',
      // Generic fallbacks for ID renames; both filter out the
      // image-only `#upload-photos` / `#upload-camera` inputs that
      // sit alongside `#upload-files`.
      'input[type="file"][multiple]:not([accept="image/*"])',
      'input[type="file"]:not([accept="image/*"])',
    ],
    textInput: [
      'div#prompt-textarea[contenteditable="true"]',
      // The newer layout doesn't have the ID.
      'div.ProseMirror[contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]',
    ],
    submitButton: [
      'button[data-testid="send-button"]',
      'button[data-testid="composer-submit-button"]',
      'button[aria-label="Send prompt"]',
      'button[aria-label*="send" i]',
    ],
    // Verifies each attached file showed up as a chip after the
    // settle. Without this, a logged-out ChatGPT silently rejects
    // non-image uploads with a toast and we falsely report Sent.
    // One wrapper per layout (older, then newer), one match per
    // attachment. The live test uses these same selectors
    // (`tests/e2e-live/chatgpt.live.spec.ts`).
    // Listing only the wrapper avoids double-counting (a chip also
    // contains a Remove button, an inner thumb, etc.) which would
    // mask partial-reject scenarios.
    attachmentPreview: [
      'div[class*="group/file-tile"]',
      '[class*="group/composer-attachment"]',
    ],
    // The newer layout disables its "+" button until it can take files.
    notReadyForFiles:
      'button[aria-label="Add files and more"]:is(:disabled, [aria-disabled="true"])',
  },
};
