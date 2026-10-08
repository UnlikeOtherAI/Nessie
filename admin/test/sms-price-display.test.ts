import assert from 'node:assert/strict'
import test from 'node:test'
import { smsCountryName, smsPriceAmount } from '../src/facades/sms/display.js'

test('SMS prices preserve tiny charges and exact integer precision', () => {
  assert.equal(smsPriceAmount('0.000000123456789', 'en-GB'), '0.000000123456789')
  assert.equal(smsPriceAmount('9007199254740993.000005', 'en-GB'), '9,007,199,254,740,993.000005')
  assert.equal(smsPriceAmount('5.5', 'en-GB'), '5.50')
})

test('regional labels and decimal separators use the current locale', () => {
  assert.equal(smsPriceAmount('8.5001', 'cs'), '8,5001')
  assert.equal(smsPriceAmount('0.000005', 'de'), '0,000005')
  assert.equal(smsCountryName('CZ', 'cs'), 'Česko')
  assert.equal(smsCountryName('JP', 'en-GB'), 'Japan')
})
