import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FINANCE_MONEY_POLICY_VERSION, FinanceAmountSchema, FinanceInvoiceCalculationInputSchema,
  FinanceLineCreditInputSchema, FinanceLineInputSchema, FinanceMoneySchema, FinancePercentageSchema,
  FinanceQuantitySchema, FinanceUnitPriceSchema,
} from '../finance-money.js'

const line = {
  lineId: 'line-a', quantity: '1', unitPrice: '0.03', discountPercent: '0',
  tax: { mode: 'exclusive', components: [{ componentId: 'tax-a', ratePercent: '20' }] },
}

test('money validates explicit catalogue currencies and their settlement scale', () => {
  for (const money of [
    { currency: 'GBP', amount: '0' }, { currency: 'EUR', amount: '-120.00' },
    { currency: 'JPY', amount: '5' }, { currency: 'KWD', amount: '1.001' },
    { currency: 'CZK', amount: '999999999999999999.99' },
  ]) assert.equal(FinanceMoneySchema.safeParse(money).success, true)
  for (const currency of ['PLN', 'HUF', 'RON', 'DKK', 'SEK', 'BGN']) {
    assert.ok(FinanceMoneySchema.safeParse({ currency, amount: '123.45' }).success)
    assert.equal(FinanceMoneySchema.safeParse({ currency, amount: '123.456' }).success, false)
  }
  for (const money of [
    { currency: 'ABC', amount: '1.00' }, { currency: 'gbp', amount: '1.00' },
    { currency: 'GBP', amount: '1.001' }, { currency: 'JPY', amount: '1.0' },
    { currency: 'KWD', amount: '1.0001' }, { currency: 'GBP', amount: '1000000000000000000' },
    { currency: 'GBP', amount: 0.1 }, { currency: 'GBP', amount: '1.00', precision: 2 },
  ]) assert.equal(FinanceMoneySchema.safeParse(money).success, false)
})

test('canonical decimal grammar refuses locale punctuation, exponents, whitespace and ambiguous signs', () => {
  for (const amount of ['1,20', '1,000.00', '1 000', '1e2', '+1', '.1', '1.', '01', '-0', '-0.00',
    ' 1', '1 ', 'NaN', 'Infinity', '0x10', '１２', '1\n', '1'.repeat(10000)]) {
    assert.equal(FinanceAmountSchema.safeParse(amount).success, false, JSON.stringify(amount.slice(0, 30)))
  }
})

test('quantity, unit price, percentage and settlement have separate bounded scales', () => {
  assert.equal(FinanceQuantitySchema.safeParse('1.123456').success, true)
  assert.equal(FinanceQuantitySchema.safeParse('1.1234567').success, false)
  assert.equal(FinanceQuantitySchema.safeParse('1000000000000').success, false)
  assert.equal(FinanceQuantitySchema.safeParse('0').success, false)
  assert.equal(FinanceUnitPriceSchema.safeParse('0.12345678').success, true)
  assert.equal(FinanceUnitPriceSchema.safeParse('0.123456789').success, false)
  assert.equal(FinancePercentageSchema.safeParse('100.000000').success, true)
  assert.equal(FinancePercentageSchema.safeParse('100.000001').success, false)
  assert.equal(FinancePercentageSchema.safeParse('-1').success, false)
})

test('calculation policy and discount ordering cannot be omitted or silently selected', () => {
  const input = { policyVersion: FINANCE_MONEY_POLICY_VERSION, currency: 'GBP', lines: [line] }
  assert.equal(FinanceInvoiceCalculationInputSchema.safeParse(input).success, true)
  assert.equal(FinanceInvoiceCalculationInputSchema.safeParse({ ...input, policyVersion: undefined }).success, false)
  assert.equal(FinanceInvoiceCalculationInputSchema.safeParse({ ...input, policyVersion: 'aggregate' }).success, false)
  assert.equal(FinanceLineInputSchema.safeParse({ ...line, discountPercent: undefined }).success, false)
  assert.equal(FinanceLineInputSchema.safeParse({ ...line, fixedDiscount: '0.01' }).success, false)
  assert.equal(FinanceLineInputSchema.safeParse({ ...line, quantity: '-1' }).success, false)
})

test('unsupported compound, multi-inclusive and unspecified tax bases refuse', () => {
  for (const tax of [
    { mode: 'compound', components: [] }, { mode: 'exempt' },
    { mode: 'none', components: [] },
    { mode: 'exclusive', components: [{ componentId: 'a', ratePercent: '20', compounded: true }] },
    { mode: 'inclusive', components: [{ componentId: 'a', ratePercent: '20' },
      { componentId: 'b', ratePercent: '5' }] },
  ]) assert.equal(FinanceLineInputSchema.safeParse({ ...line, tax }).success, false)
})

test('credit input cannot smuggle allocation/refund or requested tax into original capacity', () => {
  const input = { policyVersion: FINANCE_MONEY_POLICY_VERSION, currency: 'GBP',
    originalLine: { lineId: 'a', netAmount: '0.03', grossAmount: '0.04',
      taxComponents: [{ componentId: 't', amount: '0.01' }] },
    creditedNetAmount: '0.00', creditedTaxComponents: [{ componentId: 't', amount: '0.00' }], netAmount: '0.01' }
  assert.equal(FinanceLineCreditInputSchema.safeParse(input).success, true)
  for (const extra of [{ refundedAmount: '0.01' }, { allocatedAmount: '0.01' }, { taxAmount: '0.01' },
    { roundingResidual: '0.01' }]) {
    assert.equal(FinanceLineCreditInputSchema.safeParse({ ...input, ...extra }).success, false)
  }
})
