import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import enGB from '../i18n/locales/en-GB/native.json'
import { nativeAppCopy } from './native-app-copy'

const locales = ['en-GB', 'en-US', 'cs', 'de', 'fr', 'it', 'es']
const catalogue = (locale: string): typeof enGB => JSON.parse(readFileSync(
  fileURLToPath(new URL(`../i18n/locales/${locale}/native.json`, import.meta.url).toString()), 'utf8',
)) as typeof enGB

const entries = (copy: typeof enGB): Array<[string, string]> => Object.entries(copy)
  .flatMap(([section, values]) => Object.entries(values).map(([key, value]): [string, string] => [
    `${section}.${key}`, value,
  ]))
const tokens = (value: string): string[] => (value.match(/\{[^}]+\}/gu) ?? []).sort()

test('all native catalogues have matching keys and placeholders', () => {
  const expected = entries(enGB)
  for (const locale of locales) {
    const actual = entries(catalogue(locale))
    assert.deepEqual(actual.map(([key]) => key).sort(), expected.map(([key]) => key).sort(), locale)
    const values = new Map(actual)
    for (const [key, value] of expected) {
      assert.deepEqual(tokens(values.get(key)!), tokens(value), `${locale}: ${key}`)
    }
    assert.equal(values.get('updates.title')?.includes('{app}'), true, locale)
    assert.equal(values.get('connection.title')?.includes('{app}'), true, locale)
  }
})

test('native app titles use each display name in every language without changing other copy', () => {
  for (const locale of locales) {
    const source = catalogue(locale)
    for (const appName of ['Nessie', 'Nessie Family']) {
      const copy = nativeAppCopy(source, appName)
      assert.equal(copy.updates.title, source.updates.title.replace('{app}', appName), locale)
      assert.equal(copy.connection.title, source.connection.title.replace('{app}', appName), locale)
      assert.ok(copy.updates.title.includes(appName), locale)
      assert.ok(copy.connection.title.includes(appName), locale)
      for (const [key, value] of entries(copy)) {
        assert.ok(!value.includes('{app}'), `${locale}: ${key}`)
        if (key !== 'updates.title' && key !== 'connection.title') {
          assert.equal(value, new Map(entries(source)).get(key), `${locale}: ${key}`)
        }
      }
      assert.ok(copy.updates.ready.includes('{version}'), locale)
      assert.ok(source.updates.title.includes('{app}'), 'catalogue must remain reusable for the other app')
    }
  }
  assert.equal(nativeAppCopy(enGB, 'Nessie').updates.title, 'Update Nessie?')
  assert.equal(nativeAppCopy(enGB, 'Nessie Family').updates.title, 'Update Nessie Family?')
  assert.equal(nativeAppCopy(enGB, 'Nessie').connection.title, 'Can’t reach Nessie')
  assert.equal(nativeAppCopy(enGB, 'Nessie Family').connection.title, 'Can’t reach Nessie Family')
})
