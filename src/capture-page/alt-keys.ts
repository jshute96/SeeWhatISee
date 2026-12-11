// Reads the key of an `Alt` shortcut (Alt+C, Alt+S, Alt +/-, ...).
//
// Windows and Linux report the plain key in `e.key`. macOS doesn't:
// Option is how Mac users type symbols and accented letters, so
// Option+C arrives as `ç`, Option+- as `–`, and Option+N as `Dead`.
// On a Mac the key therefore comes from `e.code`, the physical key,
// translated through the user's keyboard layout.
//
// Option+key is also ordinary typing on a Mac (`ś` on a Polish
// keyboard, `@` on a German one), so in a text field Option alone is
// left to the field. Control+Option is what Mac browsers use for page
// shortcuts, and it works everywhere on the page.

import { isTextEntry } from './menu-keys.js';

// `navigator.platform` is deprecated but still the simplest reliable
// check in Chrome.
export const isMacPlatform =
  /Mac|iP(hone|ad|od)/i.test(navigator.platform || '') ||
  /Mac OS X/.test(navigator.userAgent);

/** Maps `e.code` to the character the key types without modifiers. */
interface LayoutMap {
  get(code: string): string | undefined;
}

let layout: LayoutMap | null = null;

/** Load the keyboard layout. */
async function refreshLayout(): Promise<void> {
  try {
    const { keyboard } = navigator as Navigator & {
      keyboard?: { getLayoutMap(): Promise<LayoutMap> };
    };
    if (keyboard) layout = await keyboard.getLayoutMap();
  } catch (err) {
    console.info('[SeeWhatISee] keyboard layout unavailable; assuming QWERTY:', err);
  }
}

if (isMacPlatform) {
  void refreshLayout();
  // The user can switch layouts while the page is open, and no event
  // reports it. Reload as Option goes down, ahead of the key after it.
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Alt') void refreshLayout();
  }, true);
}

/** The key on a US keyboard, for when the layout isn't available. */
function usKey(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (code === 'Minus' || code === 'NumpadSubtract') return '-';
  if (code === 'Equal') return '=';
  if (code === 'NumpadAdd') return '+';
  return null;
}

/**
 * The lower-case key pressed along with Alt (Option on a Mac), or
 * `null` if this press can't be an Alt shortcut.
 */
export function altShortcutKey(e: KeyboardEvent): string | null {
  if (!e.altKey) return null;
  if (!isMacPlatform) return e.key.toLowerCase();
  if (e.metaKey) return null;
  if (!e.ctrlKey && isTextEntry(document.activeElement)) return null;
  return (layout?.get(e.code) ?? usKey(e.code))?.toLowerCase() ?? null;
}
