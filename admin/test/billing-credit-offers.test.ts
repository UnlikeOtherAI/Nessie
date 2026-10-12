import assert from 'node:assert/strict'
import test from 'node:test'

import { creditOfferRate, creditOfferTerms } from '../src/facades/billing/credit-offers.js'

const usd = {
  payment_amount: { amount: '20', amount_minor: '2000', currency: 'USD' as const, display: 'US$20.00' },
  credits_received: { credits: '20000', display: '20,000 credits',
    usd_equivalent: { amount: '20', currency: 'USD' as const, display: 'US$20.00' } },
}
const rate = { currency: 'EUR' as const, usd_per_unit: '1.1464', source: 'stripe' as const,
  as_of: '2026-10-12T12:00:00.000Z', display: 'At today’s rate, 1 EUR = 1.1464 USD.' }
const eur = {
  payment_amount: { amount: '50', amount_minor: '5000', currency: 'EUR' as const, display: '€50.00' },
  credits_received: { credits: '57320', display: '57,320 credits',
    usd_equivalent: { amount: '57.32', currency: 'USD' as const, display: 'US$57.32' } },
  credit_rate: rate,
}

test('a USD offer reads exactly as it always has', () => {
  assert.deepEqual(creditOfferTerms(usd),
    { key: 'buy.offerTerms', values: { price: 'US$20.00', credits: '20,000 credits' } })
  assert.equal(creditOfferRate([usd, usd]), null)
})

test('a region-currency offer reads as about what the payment buys, from UOA\'s own figures', () => {
  assert.deepEqual(creditOfferTerms(eur),
    { key: 'buy.regionOfferTerms', values: { price: '€50.00', credits: '57,320 credits', usd: 'US$57.32' } })
  assert.equal(creditOfferRate([usd, eur]), rate.display)
})
