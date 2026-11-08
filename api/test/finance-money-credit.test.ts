import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FINANCE_MONEY_POLICY_VERSION, type FinanceAcceptedLine, type FinanceLineCreditInput,
} from '@nessie/schemas/finance-money'
import {
  calculateFinanceInvoice, calculateFinanceLineCredit, FinanceMoneyError,
} from '../src/services/finance-money/index.js'

const policyVersion = FINANCE_MONEY_POLICY_VERSION
const originalLine: FinanceAcceptedLine = { lineId: 'original-a', netAmount: '0.03', grossAmount: '0.04',
  taxComponents: [{ componentId: 'vat', amount: '0.01' }] }
const input: FinanceLineCreditInput = { policyVersion, currency: 'GBP', originalLine,
  creditedNetAmount: '0.00', creditedTaxComponents: [{ componentId: 'vat', amount: '0.00' }], netAmount: '0.01' }
const fails = (run: () => unknown, code: string) => assert.throws(run,
  (error: unknown) => error instanceof FinanceMoneyError && error.code === code)

test('three partial credits consume exact original net and cumulative tax: 0.00/0.01/0.00', () => {
  let state = input
  const credits = []
  for (let step = 0; step < 3; step++) {
    const result = calculateFinanceLineCredit(state)
    credits.push(result)
    state = { ...state, creditedNetAmount: result.cumulativeNetAmount,
      creditedTaxComponents: result.cumulativeTaxComponents }
  }
  assert.deepEqual(credits.map((result) => result.line.taxComponents[0]?.amount), ['0.00', '0.01', '0.00'])
  assert.deepEqual(credits.map((result) => result.line.grossAmount), ['0.01', '0.02', '0.01'])
  assert.equal(credits[2]?.remainingNetAmount, '0.00')
  assert.deepEqual(credits[2]?.remainingTaxComponents, [{ componentId: 'vat', amount: '0.00' }])
  fails(() => calculateFinanceLineCredit(state), 'capacity_exceeded')
})

test('gross-220 fixture refuses exhausted taxable line despite independent document/other-line capacity', () => {
  const original = calculateFinanceInvoice({ policyVersion, currency: 'GBP', lines: [
    { lineId: 'a', quantity: '1', unitPrice: '100', discountPercent: '0',
      tax: { mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '20' }] } },
    { lineId: 'b', quantity: '1', unitPrice: '100', discountPercent: '0', tax: { mode: 'none' } },
  ] })
  assert.equal(original.grossAmount, '220.00')
  const [a, b] = original.lines
  assert.ok(a && b)
  const full = calculateFinanceLineCredit({ ...input, originalLine: a, netAmount: '100' })
  assert.equal(full.line.grossAmount, '120.00')
  const exhausted = { ...input, originalLine: a, creditedNetAmount: full.cumulativeNetAmount,
    creditedTaxComponents: full.cumulativeTaxComponents, netAmount: '50' }
  fails(() => calculateFinanceLineCredit(exhausted), 'capacity_exceeded')
  const other = calculateFinanceLineCredit({ ...input, originalLine: b, creditedTaxComponents: [], netAmount: '100' })
  assert.equal(other.line.grossAmount, '100.00')
  // Settlement cannot change issued correction consumption; such fields are not accepted inputs.
  for (const extra of [{ refundedAmount: '50' }, { reversedAllocation: '70' }, { allocatedAmount: '0' }]) {
    fails(() => calculateFinanceLineCredit({ ...exhausted, ...extra }), 'invalid_input')
  }
})

test('multiple original taxes are bounded independently; full remainder consumes each exact residual', () => {
  const multi = { ...input, originalLine: { ...originalLine, grossAmount: '0.06', taxComponents: [
    { componentId: 'a', amount: '0.01' }, { componentId: 'b', amount: '0.02' },
  ] }, creditedTaxComponents: [{ componentId: 'b', amount: '0.00' }, { componentId: 'a', amount: '0.00' }] }
  const first = calculateFinanceLineCredit(multi)
  assert.deepEqual(first.line.taxComponents, [{ componentId: 'a', amount: '0.00' },
    { componentId: 'b', amount: '0.01' }])
  const rest = calculateFinanceLineCredit({ ...multi, creditedNetAmount: first.cumulativeNetAmount,
    creditedTaxComponents: first.cumulativeTaxComponents, netAmount: '0.02' })
  assert.deepEqual(rest.line.taxComponents, [{ componentId: 'a', amount: '0.01' },
    { componentId: 'b', amount: '0.01' }])
  assert.deepEqual(rest.remainingTaxComponents, [{ componentId: 'a', amount: '0.00' },
    { componentId: 'b', amount: '0.00' }])
  fails(() => calculateFinanceLineCredit({ ...multi,
    creditedTaxComponents: [{ componentId: 'a', amount: '0.02' }, { componentId: 'b', amount: '0' }],
  }), 'capacity_exceeded')
})

test('unsupported zero-net/tax-only correction and inconsistent accepted/prior components refuse', () => {
  fails(() => calculateFinanceLineCredit({ ...input, originalLine: { ...originalLine,
    netAmount: '0.00', grossAmount: '0.01' } }), 'unsupported_correction_basis')
  fails(() => calculateFinanceLineCredit({ ...input, netAmount: '0.00' }), 'unsupported_correction_basis')
  fails(() => calculateFinanceLineCredit({ ...input, originalLine: { ...originalLine, grossAmount: '0.05' } }),
    'invalid_components')
  fails(() => calculateFinanceLineCredit({ ...input, creditedNetAmount: '0.02' }), 'invalid_components')
  fails(() => calculateFinanceLineCredit({ ...input, creditedTaxComponents: [] }), 'invalid_components')
  fails(() => calculateFinanceLineCredit({ ...input,
    creditedTaxComponents: [{ componentId: 'other', amount: '0.00' }] }), 'invalid_components')
  fails(() => calculateFinanceLineCredit({ ...input, creditedTaxComponents: [
    { componentId: 'vat', amount: '0.00' }, { componentId: 'vat', amount: '0.00' },
  ] }), 'invalid_components')
  fails(() => calculateFinanceLineCredit({ ...input, netAmount: '-0.01' }), 'invalid_input')
})

test('accepted post-discount originals, rather than current line rates, define correction amounts', () => {
  const result = calculateFinanceLineCredit({ ...input, netAmount: '10',
    originalLine: { lineId: 'accepted-old-policy', netAmount: '10.00', grossAmount: '13.00',
      taxComponents: [{ componentId: 'accepted-tax', amount: '3.00' }] },
    creditedTaxComponents: [{ componentId: 'accepted-tax', amount: '0.00' }],
  })
  assert.equal(result.line.netAmount, '10.00')
  assert.equal(result.line.grossAmount, '13.00')
})

test('bounded small-cent partitions conserve each original component across every partial credit', () => {
  const cents = (units: bigint) => (units / 100n).toString() + '.' + (units % 100n).toString().padStart(2, '0')
  for (let net = 1n; net <= 12n; net++) {
    for (let tax = 0n; tax <= 6n; tax++) {
      let state: FinanceLineCreditInput = { ...input,
        originalLine: { ...originalLine, netAmount: cents(net), grossAmount: cents(net + tax),
          taxComponents: [{ componentId: 'vat', amount: cents(tax) }] } }
      let taxSum = 0n
      for (let credited = 1n; credited <= net; credited++) {
        const result = calculateFinanceLineCredit(state)
        const cumulativeOracle = (tax * credited * 2n + net) / (2n * net)
        assert.equal(result.cumulativeTaxComponents[0]?.amount, cents(cumulativeOracle))
        taxSum += BigInt((result.line.taxComponents[0]?.amount ?? '').replace('.', ''))
        state = { ...state, creditedNetAmount: result.cumulativeNetAmount,
          creditedTaxComponents: result.cumulativeTaxComponents }
      }
      assert.equal(taxSum, tax)
    }
  }
})
