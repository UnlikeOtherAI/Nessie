import assert from 'node:assert/strict'
import test from 'node:test'

import { chooseInitialLanguage } from '../src/i18n/i18n'
import { languageFromCountry, languageFromInterface } from '../src/i18n/languages'

test('browser UI preferences choose the first supported language and retain English region', () => {
  assert.equal(languageFromInterface(['nl-NL', 'fr-CA', 'en-US']), 'fr')
  assert.equal(languageFromInterface(['en-US', 'de-DE']), 'en-US')
  assert.equal(languageFromInterface(['en-Latn-US']), 'en-US')
  assert.equal(languageFromInterface(['en-AU']), 'en-GB')
  assert.equal(languageFromInterface(['cs-CZ']), 'cs')
  assert.equal(languageFromInterface(['nl-NL']), null)
})

test('GeoIP chooses a supported language only for countries with a clear match', () => {
  assert.equal(languageFromCountry('US'), 'en-US')
  assert.equal(languageFromCountry('CZ'), 'cs')
  assert.equal(languageFromCountry('AT'), 'de')
  assert.equal(languageFromCountry('MX'), 'es')
  assert.equal(languageFromCountry('CH'), null)
  assert.equal(languageFromCountry(null), null)
})

test('explicit choices beat storage and interface; GeoIP is queried only when needed', async () => {
  let lookups = 0
  const lookup = async () => {
    lookups += 1
    return 'CZ'
  }
  assert.equal(await chooseInitialLanguage('it', 'de', ['fr-FR'], lookup), 'it')
  assert.equal(await chooseInitialLanguage(null, 'de', ['fr-FR'], lookup), 'de')
  assert.equal(await chooseInitialLanguage(null, null, ['fr-FR'], lookup), 'fr')
  assert.equal(lookups, 0)
  assert.equal(await chooseInitialLanguage(null, null, ['nl-NL'], lookup), 'cs')
  assert.equal(lookups, 1)
  assert.equal(await chooseInitialLanguage(null, null, [], async () => null), 'en-GB')
  assert.equal(await chooseInitialLanguage(null, null, [], async () => 'CH'), 'en-GB')
})
