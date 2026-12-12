// Loaded by `scripts/run-tests.mjs` before the first test file, for unit and
// UI runs alike.
//
// The app loads one language's catalog at a time, so `i18n.changeLanguage`
// waits for a chunk. Every test file shares one process and one i18next
// instance, and many set a language at module level or inside a test: with a
// load in flight, a later file's change supersedes an earlier one's half-way
// and a test reads another file's language. Loading every catalog here makes
// each change apply at once, so a file sees the language it set.
// `localization-lazy-catalogs.test.ts` proves the lazy path on its own instance.
import './asset-stub-hooks.mjs'
import i18n, { initializeLocalization } from '../../src/i18n/i18n.js'
import { catalogs } from './catalogs.js'

await initializeLocalization()
for (const [language, catalog] of Object.entries(catalogs)) {
  for (const [namespace, resources] of Object.entries(catalog)) {
    i18n.addResourceBundle(language, namespace, resources)
  }
}
