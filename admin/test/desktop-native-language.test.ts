import assert from 'node:assert/strict'
import test from 'node:test'

import { publishNativeLanguage } from '../src/lib/native-shell.js'

/** The shell says its own refusals in this language, so Windows and Linux need it too. */
for (const os of ['macos', 'windows', 'linux']) {
  test(`tells the ${os} desktop shell which language the person reads`, async () => {
    const originalWindow = globalThis.window
    let sent: (value: unknown) => void = () => undefined
    const call = new Promise((resolve) => { sent = resolve })
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        __TAURI_INTERNALS__: {
          invoke: (command: string, args: unknown) => {
            sent({ command, args })
            return Promise.resolve()
          },
        },
        __nessieDesktopShell: { os, surface: 'desktop-tauri' },
      },
    })
    try {
      publishNativeLanguage('cs')
      assert.deepEqual(await call, { command: 'desktop_set_menu_language', args: { language: 'cs' } })
    } finally {
      Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
    }
  })
}
