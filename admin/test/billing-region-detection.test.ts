import assert from 'node:assert/strict'
import test from 'node:test'

import {
  billingRegionForCountry,
  browserCountry,
  detectBillingRegion,
} from '../src/facades/billing/region-detection.js'

test('a country bills in the UK, Europe or the US, as UOA suggests it', () => {
  assert.equal(billingRegionForCountry('GB'), 'UK')
  // The EU, the other EEA members and Switzerland.
  for (const country of ['IE', 'CZ', 'DE', 'CH', 'NO', 'IS', 'LI']) {
    assert.equal(billingRegionForCountry(country), 'EUROPE', country)
  }
  for (const country of ['US', 'JP', 'CA', 'UA', 'TR', 'RU']) assert.equal(billingRegionForCountry(country), 'US', country)
  for (const unknown of ['ZZ', 'XX', '', null, undefined]) {
    assert.equal(billingRegionForCountry(unknown), 'US', String(unknown))
  }
  assert.equal(billingRegionForCountry(' gb '), 'UK')
})

test('the browser is where its time zone is, else where its language says', () => {
  assert.equal(browserCountry({ timeZone: 'Europe/London', language: 'cs-CZ' }), 'GB')
  assert.equal(browserCountry({ timeZone: 'Europe/Zurich', language: 'en-US' }), 'CH')
  assert.equal(browserCountry({ timeZone: 'Europe/Oslo' }), 'NO')
  assert.equal(browserCountry({ timeZone: 'Europe/Dublin' }), 'IE')
  // A real zone outside the UK and Europe is somewhere else, whatever the language.
  assert.equal(browserCountry({ timeZone: 'Asia/Tokyo', language: 'en-GB' }), 'ZZ')
  assert.equal(browserCountry({ timeZone: 'America/New_York', language: 'de-DE' }), 'ZZ')
  assert.equal(browserCountry({ timeZone: 'Europe/Kyiv', language: 'en-GB' }), 'ZZ')
  // A zone of no place leaves it to the language, with its likely region when the tag names none.
  assert.equal(browserCountry({ timeZone: 'UTC', language: 'en-GB' }), 'GB')
  assert.equal(browserCountry({ timeZone: 'Etc/GMT+1', language: 'cs' }), 'CZ')
  assert.equal(browserCountry({ language: 'ja-JP' }), 'JP')
  assert.equal(browserCountry({ timeZone: '', language: 'not a tag!' }), null)
  assert.equal(browserCountry({}), null)
})

test('the first answer wins: UOA\'s billing-country suggestion, then the API\'s country, then the browser', () => {
  const browser = { timeZone: 'Europe/Prague', language: 'cs-CZ' }
  // UK and Europe can only come from a billing country.
  assert.equal(detectBillingRegion({ suggested: 'UK', detectedCountry: 'US', browser }), 'UK')
  assert.equal(detectBillingRegion({ suggested: 'EUROPE', detectedCountry: 'GB', browser }), 'EUROPE')
  // US is also what UOA sends with no billing country, so it falls through.
  assert.equal(detectBillingRegion({ suggested: 'US', detectedCountry: 'GB', browser }), 'UK')
  assert.equal(detectBillingRegion({ detectedCountry: 'JP', browser }), 'US')
  assert.equal(detectBillingRegion({ detectedCountry: 'NO', browser: { timeZone: 'America/Chicago' } }), 'EUROPE')
  // No country from the API: the browser decides.
  assert.equal(detectBillingRegion({ detectedCountry: null, browser }), 'EUROPE')
  assert.equal(detectBillingRegion({ browser: { timeZone: 'Europe/London' } }), 'UK')
  assert.equal(detectBillingRegion({ suggested: 'US', browser: { timeZone: 'Asia/Tokyo' } }), 'US')
  // Nothing known at all bills as the US.
  assert.equal(detectBillingRegion({ browser: {} }), 'US')
})

test('an existing organisation prefills as creation does, starting from UOA\'s suggestion', () => {
  // UnlikeOtherAI's own case: no invoice billing country, so UOA suggests US, for a person in the UK.
  const london = { timeZone: 'Europe/London', language: 'en-GB' }
  assert.equal(detectBillingRegion({ suggested: 'US', detectedCountry: 'GB', browser: london }), 'UK')
  assert.equal(detectBillingRegion({ suggested: 'US', detectedCountry: null, browser: london }), 'UK')
  assert.equal(detectBillingRegion({ suggested: 'US', browser: { timeZone: 'UTC', language: 'en-GB' } }), 'UK')
  assert.equal(detectBillingRegion({ suggested: 'EUROPE', detectedCountry: 'GB', browser: london }), 'EUROPE')
})
