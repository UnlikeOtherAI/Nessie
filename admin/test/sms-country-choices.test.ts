import assert from 'node:assert/strict'
import test from 'node:test'
import type { SmsCountryChoices } from '@nessie/schemas'
import { countryFeatures, countrySearchText } from '../src/facades/sms/country-choices'

const choices: SmsCountryChoices = { country: 'CZ', incomplete: true, types: [
  { numberType: 'mobile', addressPolicy: 'worldwide', sms: true, voice: false },
  { numberType: 'mobile', addressPolicy: 'domestic', sms: false, voice: true },
  { numberType: 'local', addressPolicy: 'locality', sms: false, voice: true },
  { numberType: 'national', addressPolicy: 'unknown', sms: true, voice: false },
] }

test('only qualifying offers contribute capabilities, including when the provider returned partial stock', () => {
  const foreign = { country: 'SE', addresses: [] }
  assert.deepEqual(countryFeatures(choices, undefined, false), ['sms', 'mobile'])
  assert.deepEqual(countryFeatures(choices, foreign, false), ['sms', 'mobile'])
  assert.deepEqual(countryFeatures(choices, { country: 'CZ', addresses: [] }, false), ['calls', 'sms', 'mobile'])
  assert.deepEqual(countryFeatures(choices, { ...foreign, addresses: [{ country: 'CZ', state: 'ready' }] }, false),
    ['calls', 'sms', 'mobile'])
  assert.deepEqual(countryFeatures(choices, { ...foreign, addresses: [{ country: 'CZ', state: 'dispatching' }] }, false),
    ['sms', 'mobile'])
  assert.deepEqual(countryFeatures(choices, foreign, true), ['calls', 'sms', 'mobile', 'local', 'national'])
})

test('country searches match localized names with or without their accents', () => {
  assert.equal(countrySearchText(' ČESKO ', 'cs'), countrySearchText('cesko', 'cs'))
})
