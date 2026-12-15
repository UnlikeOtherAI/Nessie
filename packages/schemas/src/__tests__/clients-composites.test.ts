import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { ClientAddressSchema, ClientMoneySchema, ClientObservationPeriodSchema,
  ClientPersonalNameSchema } from '../clients-composites.js'

test('money keeps exact decimal strings and uses assigned uppercase currencies', () => {
  for (const amount of ['0', '12000000.0001', '-10.25', '9999999999999999999999.9999']) {
    assert.equal(ClientMoneySchema.parse({ amount, currency: 'GBP' }).amount, amount)
  }
  for (const amount of ['1.12345', '1e3', 'NaN', '', '01.25', 12.5]) {
    assert.equal(ClientMoneySchema.safeParse({ amount, currency: 'GBP' }).success, false)
  }
  for (const currency of ['ZZZ', 'gbp', 'UKP', '']) {
    assert.equal(ClientMoneySchema.safeParse({ amount: '0', currency }).success, false)
  }
})

test('partial international addresses and structured names retain unknown members', () => {
  const address = { city: 'Praha', country: 'CZ', building: 'A', lat: 50.08 }
  assert.deepEqual(ClientAddressSchema.parse(address), address)
  assert.equal(ClientAddressSchema.safeParse({ lat: 91 }).success, false)
  assert.equal(ClientAddressSchema.safeParse({ country: 'United Kingdom' }).success, false)
  const name = { first: 'Ana', last: 'López', full: 'Dr Ana López', original: 'retained' }
  assert.deepEqual(ClientPersonalNameSchema.parse(name), name)
  assert.equal(ClientPersonalNameSchema.safeParse({}).success, false)
})

test('financial periods remain separate facts with explicit valid dates', () => {
  assert.ok(ClientObservationPeriodSchema.safeParse({ periodStart: '2025-01-01', periodEnd: '2025-12-31',
    observedOn: '2026-02-01' }).success)
  assert.equal(ClientObservationPeriodSchema.safeParse({ periodStart: '2026-12-31', periodEnd: '2026-01-01',
    observedOn: '2026-02-01' }).success, false)
})
