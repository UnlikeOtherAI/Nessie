import assert from 'node:assert/strict'
import test from 'node:test'
import i18n, { initializeLocalization } from '../src/i18n/i18n.js'
import { catalogs } from './support/catalogs.js'

const otherLanguagesLoaded = (active: readonly string[]): string[] =>
  Object.keys(catalogs).filter((code) => !active.includes(code) && i18n.hasResourceBundle(code, 'shell'))

test('boots with only the starting language loaded', async () => {
  await initializeLocalization()
  const started = i18n.language
  assert.ok(i18n.hasResourceBundle(started, 'accountMenu'))
  assert.deepEqual(otherLanguagesLoaded([started]), [])
})

test('a language change loads that catalog before it applies, with no fallback language', async () => {
  await initializeLocalization()
  await i18n.changeLanguage('en-GB')
  const czech = i18n.changeLanguage('cs')
  assert.equal(i18n.language, 'en-GB', 'the previous language stays on screen while Czech loads')
  await czech
  assert.equal(i18n.language, 'cs')
  const title = catalogs.cs.shell.navigation.projects
  assert.equal(i18n.t('navigation.projects', { ns: 'shell' }), title)
  assert.notEqual(title, catalogs['en-GB'].shell.navigation.projects)
  assert.deepEqual(otherLanguagesLoaded(['en-GB', 'cs', 'en-US']), [])
})
