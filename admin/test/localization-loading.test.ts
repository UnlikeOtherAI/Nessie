import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogLoaders, loadCatalog, translationNamespaces } from '../src/i18n/catalogs'
import i18n, { initializeLocalization, prepareLanguage } from '../src/i18n/i18n'
import { LANGUAGES } from '../src/i18n/languages'

test('catalog loading deduplicates concurrent callers for the same language', async () => {
  const first = loadCatalog('it')
  assert.equal(first, loadCatalog('it'))
  assert.equal((await first).channels.messageFeed.today, 'Oggi')
})

test('an unavailable language chunk can be retried without changing the active language', async () => {
  const original = catalogLoaders.it
  const previous = i18n.language
  catalogLoaders.it = async () => { throw new Error('Synthetic offline chunk') }
  try {
    await assert.rejects(prepareLanguage('it'), /Synthetic offline chunk/)
    assert.equal(i18n.language, previous)
  } finally {
    catalogLoaders.it = original
  }
  assert.equal((await loadCatalog('it')).channels.messageFeed.today, 'Oggi')
})

test('all seven languages load completely before the visible language changes', async () => {
  await initializeLocalization()
  const previous = i18n.language
  try {
    for (const { code } of LANGUAGES) {
      const before = i18n.language
      await prepareLanguage(code)
      assert.equal(i18n.language, before)
      for (const namespace of translationNamespaces) assert.ok(i18n.hasResourceBundle(code, namespace), `${code}/${namespace}`)
      await i18n.changeLanguage(code)
      assert.equal(i18n.resolvedLanguage, code)
      assert.notEqual(i18n.t('messageFeed.today', { ns: 'channels' }), 'messageFeed.today')
    }
  } finally {
    await i18n.changeLanguage(previous)
  }
})
