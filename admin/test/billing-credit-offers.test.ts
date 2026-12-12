import assert from 'node:assert/strict'
import test from 'node:test'
import { formatCreditCount } from '../src/facades/billing/credit-display.js'

import {
  aboutCredits, creditOfferRate, creditOfferTerms, creditsFigure, regionCurrencyValue, reloadOptionSentence,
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

/** The catalogue's English, so the figures each helper hands it can be read in place. */
const english: Record<string, string> = {
  'credits.about': 'about {{credits}} credits',
  'buy.offerTerms': '{{price}} — {{credits}}',
  'buy.rate': 'Today’s rate: {{unit}} ≈ {{credits}} credits',
  'autoTopUp.option': 'When credits fall below {{threshold}}, add {{price}} ({{credits}}). At most {{cap}} a month.',
}
const t = (key: string, values: Record<string, string>) =>
  english[key]!.replace(/{{(\w+)}}/g, (_, name: string) => values[name] ?? '')

test('an about figure keeps three significant figures, whatever its size or sign', () => {
  assert.equal(aboutCredits('57320'), 57300)
  assert.equal(aboutCredits('48312'), 48300)
  assert.equal(aboutCredits('1146400'), 1150000)
  assert.equal(aboutCredits('573'), 573)
  assert.equal(aboutCredits('41.6'), 42)
  assert.equal(aboutCredits('-1046'), -1050)
  assert.equal(aboutCredits('0'), 0)
})

test('UOA\'s credits read exactly; only rate-following credits read as about, in the reader\'s numbers', () => {
  assert.equal(creditsFigure(usd.credits_received, false, t, 'en-GB'), '20,000 credits')
  assert.equal(creditsFigure(eur.credits_received, true, t, 'en-GB'), 'about 57,300 credits')
  assert.equal(creditsFigure({ credits: '-1046', display: '-1,046 credits' }, true, t, 'en-GB'),
    'about 1,050 credits', 'A debt\'s size; its label already says it is owed')
})

test('an offer reads as its price, then its credits, with no dollar figure beside a region currency', () => {
  assert.equal(creditOfferTerms(usd, t, 'en-GB'), 'US$20.00 — 20,000 credits')
  assert.equal(creditOfferTerms(eur, t, 'en-GB'), '€50.00 — about 57,300 credits')
})

test('today\'s rate is stated in credits per unit of the region currency, or not at all for USD', () => {
  assert.equal(creditOfferRate([usd, usd], '1000', t, 'en-GB'), null)
  assert.equal(creditOfferRate([usd, eur], '1000', t, 'en-GB'), 'Today’s rate: €1 ≈ 1,146 credits')
  assert.equal(creditOfferRate([{ credit_rate: { ...rate, currency: 'GBP', usd_per_unit: '1.3381' } }], '1000', t,
    'en-GB'), 'Today’s rate: £1 ≈ 1,338 credits')
})

const usdOption = {
  threshold: { credits: '5000', display: '5,000 credits',
    usd_equivalent: { amount: '5', currency: 'USD' as const, display: 'US$5.00' } },
  refill_payment_amount: usd.payment_amount, refill_credits_received: usd.credits_received,
  monthly_cap: { amount: '100', amount_minor: '10000', currency: 'USD' as const, display: 'US$100.00' },
}

test('exact credit counts preserve six decimal places, negative zero and integers beyond float precision', () => {
  assert.equal(formatCreditCount('13000.500001', 'en-GB'), '13,000.500001')
  assert.equal(formatCreditCount('-0.000001', 'en-GB'), '-0.000001')
  assert.equal(formatCreditCount('9007199254740993', 'en-GB'), '9,007,199,254,740,993')
  assert.equal(formatCreditCount('-9007199254740993.000001', 'de'), '-9.007.199.254.740.993,000001')
  assert.equal(formatCreditCount('13000.500001', 'cs'), '13\u00a0000,500001')
  assert.equal(formatCreditCount('13000.500001', 'fr'), '13\u202f000,500001')
  assert.equal(formatCreditCount('0', 'en-GB'), '0')
})

test('an exact automatic top-up threshold never loses fractional credits or large integer precision', () => {
  assert.match(reloadOptionSentence({ ...usdOption,
    threshold: { ...usdOption.threshold, credits: '9007199254740993.000001' },
  }, t, 'en-GB'), /below 9,007,199,254,740,993\.000001,/u)
})

test('a USD reload option is one sentence in exact credits', () => {
  assert.equal(reloadOptionSentence(usdOption, t, 'en-GB'),
    'When credits fall below 5,000, add US$20.00 (20,000 credits). At most US$100.00 a month.')
})

test('a region-currency reload option is one sentence in its currency, its credits about, from UOA\'s figures', () => {
  assert.equal(reloadOptionSentence({
    threshold: { credits: '11464', display: '11,464 credits',
      usd_equivalent: { amount: '11.464', currency: 'USD', display: 'US$11.46' } },
    threshold_value: { amount: '10', amount_minor: '1000', currency: 'EUR', display: '€10.00' },
    refill_payment_amount: eur.payment_amount, refill_credits_received: eur.credits_received, credit_rate: rate,
    monthly_cap: { amount: '200', amount_minor: '20000', currency: 'EUR', display: '€200.00' },
  }, t, 'en-GB'), 'When credits fall below €10.00, add €50.00 (about 57,300 credits). At most €200.00 a month.')
})

test('only a GBP or EUR value is shown; a USD region\'s, or none, stays as it was', () => {
  const euro = { amount: '29.77', amount_minor: '2977', currency: 'EUR', display: '€29.77' }
  assert.equal(regionCurrencyValue(euro), euro)
  assert.equal(regionCurrencyValue({ ...euro, currency: 'GBP' })?.currency, 'GBP')
  assert.equal(regionCurrencyValue({ ...euro, currency: 'USD' }), null)
  assert.equal(regionCurrencyValue(null), null)
  assert.equal(regionCurrencyValue(undefined), null)
})
