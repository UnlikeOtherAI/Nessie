import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CountryTaxCalculationRequestSchema } from '@nessie/schemas/finance-country-tax'
import { exportEntityDataset, importFinanceData } from '../src/services/finance-cfo-sandbox/import-export.js'
import { GbCountryFinanceHandler } from '../src/services/finance-country/variants/west-islands.js'

const gb = new GbCountryFinanceHandler()
const receipt = {
  id: 'r', number: 'R1', date: '2026-03-28', netAmount: 1000,
  supplierName: 'Example', supplierCountry: 'GB', vatRatePercent: 20,
}
const invoice = {
  id: 'i', number: 'I1', date: '2026-03-10', netAmount: 1000,
  customerName: 'Example', customerCountry: 'FR', vatRatePercent: 0, vatTreatment: 'intra_eu_b2b',
}
function boxes(receipts: unknown[] = [], invoices: unknown[] = []) {
  const input = CountryTaxCalculationRequestSchema.parse({
    countryCode: 'GB', entityName: 'Example', taxYear: 2026, receipts, invoices,
    periodStart: '2026-01-01', periodEnd: '2026-03-31',
  })
  return Object.values(gb.calculateVat(input).boxes)
}

test('GB customer reverse charge requires a treatment and distinguishes deemed sales', () => {
  const rc = { ...receipt, reverseCharge: true }
  assert.throws(() => boxes([rc]), /treatment_required/)
  assert.throws(() => boxes([{ ...receipt, gbPurchaseTreatment: 'gold' }]), /treatment_required/)
  assert.deepEqual(boxes([{ ...rc, gbPurchaseTreatment: 'domestic_reverse_charge' }]),
    [200, 0, 200, 200, 0, 0, 1000, 0, 0])
  for (const gbPurchaseTreatment of ['international_services', 'gold']) {
    assert.deepEqual(boxes([{ ...rc, gbPurchaseTreatment }]), [200, 0, 200, 200, 0, 1000, 1000, 0, 0])
  }
  assert.deepEqual(boxes([{ ...receipt, gbPurchaseTreatment: 'postponed_import', vatDeductiblePercent: 40 }]),
    [200, 0, 200, 80, 120, 0, 1000, 0, 0])
})

test('GB services do not become NI goods. Qualifying NI movements enter both pairs of boxes', () => {
  assert.deepEqual(boxes([], [invoice]), [0, 0, 0, 0, 0, 1000, 0, 0, 0])
  const goods = { ...invoice, gbGoodsDispatchedFromNiToEu: true }
  const purchase = { ...receipt, gbPurchaseTreatment: 'ni_eu_acquisition', supplierCountry: 'FR' }
  assert.deepEqual(boxes([purchase], [goods]), [0, 200, 200, 200, 0, 1000, 1000, 1000, 1000])
  assert.throws(() => boxes([{ ...purchase, supplierCountry: 'GB' }]), /invalid_ni/)
  assert.throws(() => boxes([], [{ ...goods, customerCountry: 'US' }]), /invalid_ni/)
})

test('GB uses signed source VAT, reverses half-pence symmetrically and truncates only the aggregate', () => {
  const sale = { ...invoice, netAmount: 0.1, vatTreatment: 'domestic_reduced', vatRatePercent: 5 }
  assert.equal(boxes([], [sale])[0], 0.01)
  assert.deepEqual(boxes([], [sale, { ...sale, id: 'credit', netAmount: -0.1 }]), Array(9).fill(0))
  assert.deepEqual(boxes([{ ...receipt, netAmount: 1.03, gbVatAmount: 0.20 }]),
    [0, 0, 0, 0.20, -0.20, 0, 1, 0, 0])
  assert.equal(boxes([], [{ ...invoice, netAmount: 0.51 }, { ...invoice, id: '2', netAmount: 0.51 }])[5], 1)
  assert.throws(() => boxes([{ ...receipt, gbVatAmount: 300 }]), /reconciliation_required/)
  assert.throws(() => boxes([], [{ ...sale, vatRatePercent: 17, vatTreatment: 'domestic_standard' }]), /invalid_vat_rate/)
  assert.equal(boxes([{ ...receipt, date: '2025-12-31', gbVatDate: '2026-01-01' }])[3], 200)
  assert.throws(() => boxes([{ ...receipt, gbVatDate: '2026-04-01' }]), /out_of_period/)
  assert.throws(() => boxes([{ ...receipt, date: '2026-04-01' }]), /out_of_period/)
})

test('CSV retains UK tax dates, values and treatments, and unsupported schemes are rejected', () => {
  const input = CountryTaxCalculationRequestSchema.parse({
    countryCode: 'GB', entityName: 'Example', taxYear: 2026, gbVatScheme: 'standard',
    invoices: [{ ...invoice, gbGoodsDispatchedFromNiToEu: true, gbVatAmount: 0 }],
    receipts: [{ ...receipt, supplierCountry: 'FR', gbPurchaseTreatment: 'ni_eu_acquisition',
      gbVatAmount: 200, gbVatDate: '2026-03-29' }],
  })
  for (const kind of ['invoices', 'receipts'] as const) {
    const csv = exportEntityDataset(gb, input, kind, 'csv')
    const imported = importFinanceData({ kind, format: 'csv', content: csv.content.toString('utf8') })
    assert.deepEqual(imported.errors, [])
    assert.equal(imported.rows.length, 1)
    for (const [key, value] of Object.entries(input[kind][0]!)) {
      assert.equal((imported.rows[0] as Record<string, unknown>)[key], value, key)
    }
  }
  for (const gbVatScheme of ['cash', 'flat_rate', 'partial_exemption']) {
    assert.equal(CountryTaxCalculationRequestSchema.safeParse({ ...input, gbVatScheme }).success, false)
  }
})
