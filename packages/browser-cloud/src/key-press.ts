/**
 * One press of one named key in a page, for an agent's `press` and for a
 * person driving the live browser alike.
 *
 * Chrome derives `keypress` only from a `keyDown` that carries the text the
 * key produces. A `rawKeyDown` moves focus and fires shortcuts but types
 * nothing, so Enter sent that way never submitted a form or broke a line, and
 * Space never typed a space. Keys that produce text therefore go down as
 * `keyDown` with it; every other key stays a `rawKeyDown`.
 */
const KEY_DETAILS = {
  Alt: { code: 'AltLeft', key: 'Alt', keyCode: 18 },
  ArrowDown: { code: 'ArrowDown', key: 'ArrowDown', keyCode: 40 },
  ArrowLeft: { code: 'ArrowLeft', key: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { code: 'ArrowRight', key: 'ArrowRight', keyCode: 39 },
  ArrowUp: { code: 'ArrowUp', key: 'ArrowUp', keyCode: 38 },
  Backspace: { code: 'Backspace', key: 'Backspace', keyCode: 8 },
  Delete: { code: 'Delete', key: 'Delete', keyCode: 46 },
  End: { code: 'End', key: 'End', keyCode: 35 },
  Enter: { code: 'Enter', key: 'Enter', keyCode: 13, text: '\r' },
  Escape: { code: 'Escape', key: 'Escape', keyCode: 27 },
  Home: { code: 'Home', key: 'Home', keyCode: 36 },
  PageDown: { code: 'PageDown', key: 'PageDown', keyCode: 34 },
  PageUp: { code: 'PageUp', key: 'PageUp', keyCode: 33 },
  Space: { code: 'Space', key: ' ', keyCode: 32, text: ' ' },
  Tab: { code: 'Tab', key: 'Tab', keyCode: 9 },
} as const satisfies Record<string, { code: string; key: string; keyCode: number; text?: string }>

export type BrowserKey = keyof typeof KEY_DETAILS

export const isBrowserKey = (key: string): key is BrowserKey => Object.hasOwn(KEY_DETAILS, key)

export const pressBrowserKey = async (
  cdp: { call: (method: string, params?: Record<string, unknown>) => Promise<unknown> },
  key: BrowserKey,
): Promise<void> => {
  const details: { code: string; key: string; keyCode: number; text?: string } = KEY_DETAILS[key]
  const payload = { key: details.key, code: details.code, windowsVirtualKeyCode: details.keyCode }
  await cdp.call('Input.dispatchKeyEvent', details.text === undefined
    ? { type: 'rawKeyDown', ...payload }
    : { type: 'keyDown', ...payload, text: details.text })
  await cdp.call('Input.dispatchKeyEvent', { type: 'keyUp', ...payload })
}
