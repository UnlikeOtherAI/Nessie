import assert from 'node:assert/strict'
import test from 'node:test'
import i18next from 'i18next'
import { catalogBackend, localizationOptions } from '../src/i18n/i18n.js'
import { LANGUAGES } from '../src/i18n/languages.js'
import { catalogs } from './support/catalogs.js'

// The shared instance has every catalog loaded for the test run
// (support/catalog-setup.ts), so the lazy path is proved on an instance of its own.
const freshInstance = async (language: 'en-GB' | 'cs') => {
  const instance = i18next.createInstance()
  await instance.use(catalogBackend).init(localizationOptions(language))
  return instance
}

const loadedLanguages = (instance: typeof i18next): string[] =>
  LANGUAGES.map(({ code }) => code).filter((code) => instance.hasResourceBundle(code, 'shell'))

test('boots with only the starting language loaded, with no fallback language', async () => {
  const instance = await freshInstance('cs')
  assert.equal(instance.language, 'cs')
  assert.deepEqual(loadedLanguages(instance), ['cs'])
  assert.equal(instance.t('navigation.projects', { ns: 'shell' }), catalogs.cs.shell.navigation.projects)
})

test('a language change loads that catalog before it applies', async () => {
  const instance = await freshInstance('en-GB')
  const switching = instance.changeLanguage('cs')
  assert.equal(instance.language, 'en-GB', 'the previous language stays on screen while Czech loads')
  assert.equal(instance.t('navigation.projects', { ns: 'shell' }), catalogs['en-GB'].shell.navigation.projects)
  await switching
  assert.equal(instance.language, 'cs')
  assert.equal(instance.t('navigation.projects', { ns: 'shell' }), 'Projekty')
  assert.deepEqual(loadedLanguages(instance), ['en-GB', 'cs'])
})
