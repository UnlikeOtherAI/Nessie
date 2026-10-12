import assert from 'node:assert/strict'
import test from 'node:test'

import {
  creditOfferRate, creditOfferTerms, regionCurrencyValue, reloadOptionTerms,
} from '../src/facades/billing/credit-offers.js'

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

const translate = (key: string, values: Record<string, string>) =>
  key === 'autoTopUp.regionThreshold' ? `${values.value} (≈${values.credits})` : `≈${values.credits}`

test('a USD reload option reads in exact credits, with no rate', () => {
  assert.deepEqual(reloadOptionTerms({
    threshold: { credits: '5000', display: '5,000 credits',
      usd_equivalent: { amount: '5', currency: 'USD', display: 'US$5.00' } },
    refill_credits_received: usd.credits_received,
  }, translate), { threshold: '5,000 credits', credits: '20,000 credits', rate: null })
})

test('a region-currency reload reads its threshold as UOA\'s value, its credits as about, from UOA\'s figures', () => {
  assert.deepEqual(reloadOptionTerms({
    threshold: { credits: '11464', display: '11,464 credits',
      usd_equivalent: { amount: '11.464', currency: 'USD', display: 'US$11.46' } },
    threshold_value: { amount: '10', amount_minor: '1000', currency: 'EUR', display: '€10.00' },
    refill_credits_received: eur.credits_received,
    credit_rate: rate,
  }, translate), { threshold: '€10.00 (≈11,464 credits)', credits: '≈57,320 credits', rate: rate.display })
})

test('only a GBP or EUR value is shown; a USD region\'s, or none, stays as it was', () => {
  const euro = { amount: '29.77', amount_minor: '2977', currency: 'EUR', display: '€29.77' }
  assert.equal(regionCurrencyValue(euro), euro)
  assert.equal(regionCurrencyValue({ ...euro, currency: 'GBP' })?.currency, 'GBP')
  assert.equal(regionCurrencyValue({ ...euro, currency: 'USD' }), null)
  assert.equal(regionCurrencyValue(null), null)
  assert.equal(regionCurrencyValue(undefined), null)
})
