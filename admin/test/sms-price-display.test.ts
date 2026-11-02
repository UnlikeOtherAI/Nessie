import assert from 'node:assert/strict'
import test from 'node:test'
import { smsCountryName, smsMoney, smsNumberListed, smsPriceAmount } from '../src/facades/sms/display.js'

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

test('Phone numbers lists numbers that are or were ours, never a purchase that ended before it was acquired', () => {
  const acquire = (state: string) => ({ id: '00000000-0000-4000-8000-000000000001', kind: 'acquire', state })
  assert.equal(smsNumberListed({ status: 'active', operation: null }), true)
  assert.equal(smsNumberListed({ status: 'setup', operation: acquire('awaiting_payment') }), true)
  assert.equal(smsNumberListed({ status: 'unacquired', operation: acquire('uncertain') }), true,
    'An outcome still being established stays visible')
  assert.equal(smsNumberListed({ status: 'unacquired', operation: acquire('cancelled') }), false)
  assert.equal(smsNumberListed({ status: 'unacquired', operation: acquire('failed') }), false)
  assert.equal(smsNumberListed({ status: 'released', operation: null }), false)
})

test('money is written one way: the currency\'s symbol where the locale puts it, never its code', () => {
  assert.equal(smsMoney('4', 'EUR', 'en-GB'), '€4.00')
  assert.equal(smsMoney('5.5', 'GBP', 'en-GB'), '£5.50')
  assert.equal(smsMoney('12.00', 'USD', 'en-US'), '$12.00')
  assert.equal(smsMoney('0.000000123456789', 'EUR', 'en-GB'), '€0.000000123456789')
  assert.match(smsMoney('5.5', 'EUR', 'de'), /^5,50\s€$/)
})
