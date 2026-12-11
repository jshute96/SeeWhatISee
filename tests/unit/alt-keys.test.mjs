// Unit tests for `src/capture-page/alt-keys.ts`, which reads the key of
// an Alt shortcut. The Mac half can't be exercised from Playwright on
// Linux, so the page globals are stubbed and the module is imported
// once per platform.

import { test } from 'node:test';
import assert from 'node:assert/strict';

class FakeElement { isContentEditable = false; }
class FakeTextArea extends FakeElement {}
globalThis.HTMLElement = FakeElement;
globalThis.HTMLTextAreaElement = FakeTextArea;
globalThis.HTMLInputElement = class extends FakeElement {};
globalThis.window = { addEventListener() {} };
globalThis.document = { activeElement: null };

let imports = 0;

/** Import a fresh copy of the module as the given platform sees it. */
async function load(platform, layout) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      platform,
      userAgent: '',
      keyboard: layout && { getLayoutMap: async () => new Map(Object.entries(layout)) },
    },
  });
  const module = await import(`../../dist/capture-page/alt-keys.js?${imports++}`);
  await new Promise((resolve) => setImmediate(resolve)); // let the layout load
  return (event, focus = null) => {
    document.activeElement = focus;
    return module.altShortcutKey({ altKey: true, ctrlKey: false, metaKey: false, ...event });
  };
}

test('other platforms: the key is what the browser reports', async () => {
  const key = await load('Win32');
  assert.equal(key({ key: 'C', code: 'KeyC' }), 'c');
  assert.equal(key({ key: 'c', code: 'KeyC' }, new FakeTextArea()), 'c');
  assert.equal(key({ key: 'c', code: 'KeyC', altKey: false }), null);
  // AltGr+C on a Polish keyboard types a letter; it is not Alt+C.
  assert.equal(key({ key: 'ć', code: 'KeyC', ctrlKey: true }), 'ć');
});

test('Mac: the key is read past the character Option types', async () => {
  const key = await load('MacIntel');
  assert.equal(key({ key: 'ç', code: 'KeyC' }), 'c');
  assert.equal(key({ key: 'Dead', code: 'KeyN' }), 'n');
  assert.equal(key({ key: '–', code: 'Minus' }), '-');
  assert.equal(key({ key: '≠', code: 'Equal' }), '=');
  assert.equal(key({ key: 'ArrowLeft', code: 'ArrowLeft' }), null);
});

test('Mac: the keyboard layout decides which key it is', async () => {
  // On a French keyboard, A is where a US keyboard has Q.
  const key = await load('MacIntel', { KeyQ: 'a', KeyA: 'q' });
  assert.equal(key({ key: 'æ', code: 'KeyQ' }), 'a');
  assert.equal(key({ key: '‡', code: 'KeyA' }), 'q');
});

test('Mac: in a text field, Option types and Control+Option is the shortcut', async () => {
  const key = await load('MacIntel');
  const prompt = new FakeTextArea();
  assert.equal(key({ key: 'ś', code: 'KeyS' }, prompt), null);
  assert.equal(key({ key: 'ś', code: 'KeyS', ctrlKey: true }, prompt), 's');
  assert.equal(key({ key: 'ś', code: 'KeyS', metaKey: true }), null);
});
