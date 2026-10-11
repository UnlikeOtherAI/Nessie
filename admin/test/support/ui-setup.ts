// Loaded by `scripts/run-tests.mjs ui` before the first test file.
//
// Every UI test file shares one process, so what one file set up used to be
// what the next one silently relied on: thirty-odd files asserted the app's
// words without loading them, and passed only because a file earlier in the
// alphabet had. Run on its own, such a file rendered translation keys and
// failed on an assertion that had nothing to do with the change under test.
// Setting both up here gives a file run alone exactly what the suite gives it.
import * as React from 'react'

import { initializeTestLocalization } from './localization-assertions.js'

// tsx compiles the components these files import with the classic JSX
// transform, which reads `React` off the global.
;(globalThis as typeof globalThis & { React: typeof React }).React = React

// The app's words, in the language the assertions are written in.
await initializeTestLocalization()
