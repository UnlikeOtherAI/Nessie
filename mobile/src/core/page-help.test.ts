import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { FINANCE_HELP_NAMESPACES } from '../../../admin/src/facades/finance-help/content'
import { PAGE_HELP } from '../../../admin/src/facades/page-help/content'
import { meOf } from './core-fixtures'
import { PageHelps } from './services/page-help'

const locales = fileURLToPath(new URL('../../../admin/src/i18n/locales', import.meta.url).href)
const words = (locale: string) => (namespace: string): unknown =>
  JSON.parse(readFileSync(join(locales, locale, `${namespace}.json`), 'utf8'))

test('the app carries every namespace that help is written in, in each language', () => {
  const source = readFileSync(fileURLToPath(new URL('./services/help-words.ts', import.meta.url).href), 'utf8')
  const patterns = [...source.matchAll(/^\s+\/(\^.+)\/\),$/gm)].map(([, pattern]) => new RegExp(pattern ?? ''))
  assert.equal(patterns.length, source.match(/require\.context\(/g)?.length)
  const carried = (locale: string, name: string) =>
    patterns.filter(pattern => pattern.test(`./${locale}/${name}.json`)).length
  for (const locale of readdirSync(locales)) {
    for (const name of [...Object.values(PAGE_HELP).map(topic => topic.words), ...FINANCE_HELP_NAMESPACES]) {
      assert.equal(carried(locale, name), 1, `${locale}/${name}`)
    }
    assert.equal(carried(locale, 'shell'), 0)
  }

  // Android packages the same namespaces as compressed APK assets in page-copy.gradle.
  const gradle = readFileSync(
    fileURLToPath(new URL('../../modules/nessie-chat/android/page-copy.gradle', import.meta.url).href),
    'utf8',
  )
  const block = gradle.match(/def helpNamespaces = \[([\s\S]*?)\]/)?.[1] ?? ''
  const androidNamespaces = new Set([...block.matchAll(/'(\w+)'/g)].map(([, name]) => name))
  for (const name of [...Object.values(PAGE_HELP).map(topic => topic.words), ...FINANCE_HELP_NAMESPACES]) {
    assert.ok(androidNamespaces.has(name), `page-copy.gradle missing help namespace ${name}`)
  }
  assert.ok(!androidNamespaces.has('shell'))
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
