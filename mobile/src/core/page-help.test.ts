import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { buildHelpCatalog, collectHelpKeys } from '../../scripts/help-words'
import { meOf } from './core-fixtures'
import { clearHelpWordsCache, helpCatalog } from './services/help-words'
import { PageHelps } from './services/page-help'

const locales = fileURLToPath(new URL('../../../admin/src/i18n/locales', import.meta.url).href)
const generated = fileURLToPath(new URL('./services/help-words', import.meta.url).href)
const words = (locale: string) => (namespace: string): unknown =>
  JSON.parse(readFileSync(join(locales, locale, `${namespace}.json`), 'utf8'))

test('the app carries every minimal help catalog in sync with Admin locales, without extra namespaces', () => {
  const keys = collectHelpKeys()
  assert.equal(keys.has('shell'), false)
  for (const locale of readdirSync(locales).sort()) {
    const actual = JSON.parse(readFileSync(join(generated, `${locale}.generated.json`), 'utf8')) as unknown
    assert.deepEqual(actual, buildHelpCatalog(locale, keys), `${locale}.generated.json is out of sync`)
  }
  // Runtime helpWords reads the same generated catalog and can clear its in-memory cache.
  const runtimeHelps = new PageHelps(helpCatalog, error => { throw error })
  const fullHelps = new PageHelps(words, error => { throw error })
  assert.deepEqual(runtimeHelps.of('a', '/calendar', 'en-GB', meOf()), fullHelps.of('a', '/calendar', 'en-GB', meOf()))
  assert.deepEqual(runtimeHelps.of('a', '/finance/overview', 'cs', meOf()),
    fullHelps.of('a', '/finance/overview', 'cs', meOf()))
  clearHelpWordsCache()
  runtimeHelps.trim()
  assert.deepEqual(runtimeHelps.of('a', '/calendar', 'en-GB', meOf()), fullHelps.of('a', '/calendar', 'en-GB', meOf()))
})

test('help that cannot be read is reported once and shows nothing', () => {
  const reported: unknown[] = []
  const helps = new PageHelps(() => () => ({}), error => { reported.push(error) })
  assert.equal(helps.of('a', '/calendar', 'cs', meOf()), null)
  assert.equal(helps.of('a', '/calendar', 'cs', meOf()), null)
  assert.equal(reported.length, 1)
})

test('help follows the language, and a named topic goes with its screen', () => {
  const helps = new PageHelps(words, error => { throw error })
  const english = helps.of('a', '/calendar', 'en-GB', meOf())
  assert.ok(english)
  assert.notDeepEqual(helps.of('a', '/calendar', 'cs', meOf()), english)
  assert.equal(helps.name('a', 'callsOnly'), true)
  assert.equal(helps.name('a', 'callsOnly'), false)
  assert.notDeepEqual(helps.of('a', '/calendar', 'en-GB', meOf()), english)
  assert.deepEqual(helps.of('b', '/calendar', 'en-GB', meOf()), english)
  assert.equal(helps.name('a', undefined), true)
  assert.deepEqual(helps.of('a', '/calendar', 'en-GB', meOf()), english)
})
