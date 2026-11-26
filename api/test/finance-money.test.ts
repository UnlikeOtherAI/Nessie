import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FINANCE_MONEY_POLICY_VERSION, type FinanceInvoiceCalculationInput, type FinanceMoney,
} from '@nessie/schemas/finance-money'
import {
  calculateFinanceInvoice, financeMoneyFromMinorUnits, financeMoneyToMinorUnits, FinanceMoneyError,
  getFinanceCurrencyPrecision, normalizeFinanceMoney, validateFinanceMoneyRepresentation,
} from '../src/services/finance-money/index.js'

const policyVersion = FINANCE_MONEY_POLICY_VERSION
const exclusive = (lineId: string, unitPrice: string) => ({
  lineId, quantity: '1', unitPrice, discountPercent: '0',
  tax: { mode: 'exclusive' as const, components: [{ componentId: 'vat', ratePercent: '20' }] },
})
const fails = (run: () => unknown, code: string) => assert.throws(run,
  (error: unknown) => error instanceof FinanceMoneyError && error.code === code)

test('three separately rounded 0.03 exclusive lines yield exact 0.09/0.03/0.12', () => {
  const result = calculateFinanceInvoice({ policyVersion, currency: 'GBP',
    lines: ['a', 'b', 'c'].map((id) => exclusive(id, '0.03')) })
  assert.equal(result.netAmount, '0.09')
  assert.equal(result.taxAmount, '0.03')
  assert.equal(result.grossAmount, '0.12')
  assert.deepEqual(result.lines.map((line) => line.taxComponents[0]?.amount), ['0.01', '0.01', '0.01'])
  assert.equal(result.policyVersion, policyVersion)
  assert.equal(result.currencyCatalogueVersion, 'finance-currencies-v1')
  assert.equal(JSON.parse(JSON.stringify(result)).grossAmount, '0.12')
})

test('quantity and unit-price scales survive exact multiplication beyond binary-safe integers', () => {
  const result = calculateFinanceInvoice({ policyVersion, currency: 'GBP', lines: [{
    ...exclusive('a', '900719925474099.12'), tax: { mode: 'none' },
  }] })
  assert.equal(result.grossAmount, '900719925474099.12')
  const fractional = calculateFinanceInvoice({ policyVersion, currency: 'KWD', lines: [{
    ...exclusive('a', '0.12345678'), quantity: '1.123456', tax: { mode: 'none' },
  }] })
  assert.equal(fractional.grossAmount, '0.139')
})

test('discount exact extension before line rounding, then tax on accepted rounded net', () => {
  const result = calculateFinanceInvoice({ policyVersion, currency: 'GBP', lines: [{
    ...exclusive('a', '0.05'), discountPercent: '50',
  }] })
  assert.equal(result.netAmount, '0.03')
  assert.equal(result.taxAmount, '0.01')
  assert.equal(result.grossAmount, '0.04')
  const free = calculateFinanceInvoice({ policyVersion, currency: 'GBP', lines: [{
    ...exclusive('a', '999999999999999999.99999999'), discountPercent: '100',
  }] })
  assert.equal(free.grossAmount, '0.00')
})

test('inclusive tax rounds a single tax component from accepted gross, net is the exact remainder', () => {
  const result = calculateFinanceInvoice({ policyVersion, currency: 'GBP', lines: [{
    ...exclusive('a', '120'), discountPercent: '10',
    tax: { mode: 'inclusive', components: [{ componentId: 'vat', ratePercent: '20' }] },
  }] })
  assert.equal(result.netAmount, '90.00')
  assert.equal(result.taxAmount, '18.00')
  assert.equal(result.grossAmount, '108.00')
  const tie = calculateFinanceInvoice({ policyVersion, currency: 'GBP', lines: [{
    ...exclusive('a', '0.03'),
    tax: { mode: 'inclusive', components: [{ componentId: 'vat', ratePercent: '100' }] },
  }] })
  assert.equal(tie.netAmount, '0.01')
  assert.equal(tie.taxAmount, '0.02')
  assert.equal(tie.grossAmount, '0.03')
})

test('exclusive parallel taxes are rounded independently and never compound', () => {
  const result = calculateFinanceInvoice({ policyVersion, currency: 'GBP', lines: [{
    ...exclusive('a', '100'), tax: { mode: 'exclusive', components: [
      { componentId: 'a', ratePercent: '20' }, { componentId: 'b', ratePercent: '5' },
    ] },
  }] })
  assert.equal(result.netAmount, '100.00')
  assert.equal(result.taxAmount, '25.00')
  assert.equal(result.grossAmount, '125.00')
})

test('no-tax, zero, zero-decimal and three-decimal currencies retain explicit currency scale', () => {
  for (const [currency, unitPrice, expected] of [
    ['GBP', '0', '0.00'], ['JPY', '1.5', '2'], ['KWD', '1.0005', '1.001'],
  ] as const) {
    const result = calculateFinanceInvoice({ policyVersion, currency, lines: [{
      ...exclusive('a', unitPrice), tax: { mode: 'none' },
    }] })
    assert.equal(result.grossAmount, expected)
    assert.equal(result.taxAmount, currency === 'JPY' ? '0' : currency === 'KWD' ? '0.000' : '0.00')
    assert.deepEqual(result.lines[0]?.taxComponents, [])
  }
})

test('money serialization preserves signed reporting values, rejects provider precision loss', () => {
  assert.deepEqual(normalizeFinanceMoney({ currency: 'GBP', amount: '-120' }),
    { currency: 'GBP', amount: '-120.00' })
  assert.equal(financeMoneyToMinorUnits({ currency: 'KWD', amount: '1.001' }), 1001n)
  assert.deepEqual(financeMoneyFromMinorUnits('GBP', -1n), { currency: 'GBP', amount: '-0.01' })
  fails(() => validateFinanceMoneyRepresentation({ currency: 'KWD', amount: '1.001' }, 2),
    'unsupported_precision')
  assert.equal(validateFinanceMoneyRepresentation({ currency: 'KWD', amount: '1.001' }, 3).amount, '1.001')
  fails(() => getFinanceCurrencyPrecision('ABC'), 'unsupported_currency')
  fails(() => normalizeFinanceMoney({ currency: 'GBP', amount: '0.001' }), 'unsupported_precision')
  fails(() => normalizeFinanceMoney({ currency: 'GBP', amount: '1,00' }), 'invalid_input')
  fails(() => normalizeFinanceMoney(null as unknown as FinanceMoney), 'invalid_input')
})

test('unsupported policy, duplicate identities, oversized totals and unknown inputs refuse', () => {
  const input: FinanceInvoiceCalculationInput = { policyVersion, currency: 'GBP', lines: [exclusive('a', '1')] }
  fails(() => calculateFinanceInvoice({ ...input, lines: [...input.lines, ...input.lines] }), 'invalid_components')
  fails(() => calculateFinanceInvoice({ ...input, lines: [{ ...exclusive('a', '1'),
    tax: { mode: 'exclusive', components: [
      { componentId: 'a', ratePercent: '5' }, { componentId: 'a', ratePercent: '20' },
    ] },
  }] }), 'invalid_components')
  fails(() => calculateFinanceInvoice({ ...input, lines: [{
    ...exclusive('a', '999999999999999999'), quantity: '2',
  }] }), 'amount_out_of_range')
  fails(() => calculateFinanceInvoice({ ...input, lines: ['a', 'b'].map((id) => ({
    ...exclusive(id, '600000000000000000'), tax: { mode: 'none' },
  })) }), 'amount_out_of_range')
  fails(() => calculateFinanceInvoice({ ...input, policyVersion: 'unknown' } as unknown as FinanceInvoiceCalculationInput),
    'invalid_input')
})
