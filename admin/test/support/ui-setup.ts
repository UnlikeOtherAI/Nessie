// Loaded by `scripts/run-tests.mjs ui` before the first test file.
//
// Every UI test file shares one process, so what one file set up used to be
// what the next one silently relied on: thirty-odd files asserted the app's
// words without loading them, and passed only because a file earlier in the
// alphabet had. Run on its own, such a file rendered translation keys and
// failed on an assertion that had nothing to do with the change under test.
// Setting both up here gives a file run alone exactly what the suite gives it.
import { after } from 'node:test'
import * as React from 'react'
import { JSDOM } from 'jsdom'

import { initializeTestLocalization } from './localization-assertions.js'
import { retireAppQueryClient } from './app-query-client.js'
import { installTestGlobals } from './install-test-globals.js'

// tsx compiles the components these files import with the classic JSX
// transform, which reads `React` off the global.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

// React selects its input event handling when react-dom/client first loads.
// Initialise it with a DOM before any fixture can cache the Node fallback.
const dom = new JSDOM()
const restoreGlobals = installTestGlobals({ window: dom.window, document: dom.window.document })
try {
  await import('react-dom/client')
} finally {
  restoreGlobals()
  dom.window.close()
}

// The app's words, in the language the assertions are written in.
await initializeTestLocalization()

// The shared theme query client can keep a cache timer alive after the suite.
after(retireAppQueryClient)
