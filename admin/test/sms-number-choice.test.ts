import assert from 'node:assert/strict'
import test from 'node:test'
import { smsTickedNumbers } from '../src/facades/sms/number-choice.js'
import { smsPriceTimes } from '../src/facades/sms/display.js'

const offered = (...numbers: string[]) => numbers.map((number) => ({ number, country: 'GB', mobile: true as const,
  sms: true as const, addressRequirements: 'none' as const, available: true }))

test('the first offered number is ticked until the person chooses', () => {
  assert.deepEqual(smsTickedNumbers(null, offered('+447700900001', '+447700900002')), ['+447700900001'])
  assert.deepEqual(smsTickedNumbers(null, []), [])
})

test('a new read keeps the ticks it still offers, and ticks its first number when it offers none of them', () => {
  const ticks = ['+447700900002', '+447700900003']
  assert.deepEqual(smsTickedNumbers(ticks, offered('+447700900003', '+447700900009')), ['+447700900003'])
  assert.deepEqual(smsTickedNumbers(ticks, offered('+447700900008', '+447700900009')), ['+447700900008'])
  assert.deepEqual(smsTickedNumbers([], offered('+447700900008')), [], 'Unticking every number stays the choice')
})

test('a monthly price times a count is exact decimal arithmetic', () => {
  assert.equal(smsPriceTimes('1.15', 3), '3.45')
  assert.equal(smsPriceTimes('5.50', 2), '11.00')
  assert.equal(smsPriceTimes('0.000000123456789', 4), '0.000000493827156')
  assert.equal(smsPriceTimes('7', 3), '21')
  assert.equal(smsPriceTimes('0.05', 1), '0.05')
})
