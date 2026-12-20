import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { CountryTaxCalculationRequest } from '@nessie/schemas/finance-country-tax'
import {
  inferModelFamily,
  selectAdversarialReviewModel,
} from '@nessie/team-admin'
import { createDefaultCountryFinanceRegistry } from '../src/services/finance-country/index.js'
import {
  exportEntityDataset,
  exportFinanceDataToCsv,
  importFinanceData,
  neutralizeCsvCell,
  runAdversarialFinanceReview,
  runFinanceVerificationScript,
} from '../src/services/finance-cfo-sandbox/index.js'

const SAMPLE_UK_DATASET: CountryTaxCalculationRequest = {
  countryCode: 'GB',
  taxYear: 2026,
  entityName: 'Acme Digital Ltd',
  entityKind: 'company',
  vatRegistered: true,
  isSme: true,
  priorLossesBroughtForward: 0,
  invoices: [
    {
      id: 'inv-1',
      number: 'INV-2026-001',
      date: '2026-05-10',
      customerName: 'British Client Plc',
      customerCountry: 'GB',
      netAmount: 200_000,
      vatRatePercent: 20,
      vatTreatment: 'domestic_standard',
    },
    {
      id: 'inv-2',
      number: 'INV-2026-002',
      date: '2026-06-15',
      customerName: 'US Partner Inc',
      customerCountry: 'US',
      netAmount: 60_000,
      vatRatePercent: 0,
      vatTreatment: 'export_non_eu',
    },
  ],
  receipts: [
    {
      id: 'rcp-1',
      number: 'RCP-2026-001',
      date: '2026-05-12',
      supplierName: 'Cloud UK Ltd',
      supplierCountry: 'GB',
      category: 'operating_expense',
      netAmount: 10_500,
      vatRatePercent: 20,
      vatDeductiblePercent: 100,
      reverseCharge: false,
    },
  ],
  employees: [
    {
      id: 'emp-1',
      name: 'Alice Smith',
      annualGrossSalary: 50_000,
      annualPaymentsCount: 12,
      isDirector: false,
      dependentsCount: 0,
      churchTaxOptIn: false,
    },
  ],
}

describe('safe CFO CSV/JSON import & formula-neutralized export', () => {
  it('neutralizes CSV formula injection while preserving signed decimals', () => {
    assert.equal(neutralizeCsvCell('=SUM(A1:A10)'), "'=SUM(A1:A10)")
    assert.equal(neutralizeCsvCell('+CMD|calc'), "'+CMD|calc")
    assert.equal(neutralizeCsvCell('@HYPERLINK("http://evil")'), '\'@HYPERLINK("http://evil")')
    assert.equal(neutralizeCsvCell('  =1+1'), "'  =1+1")
    assert.equal(neutralizeCsvCell('-SUM(A1:A2)'), "'-SUM(A1:A2)")
    assert.equal(neutralizeCsvCell('-104.50'), '-104.50')
    assert.equal(neutralizeCsvCell('Normal Supplier Ltd'), 'Normal Supplier Ltd')
  })

  it('imports quoted CSV and JSON datasets and rejects > 500 rows', () => {
    const csv = [
      'id,number,date,customerName,customerCountry,netAmount,vatRatePercent,vatTreatment',
      '"i1","INV-1","2026-04-01","Client One","GB",1000,20,"domestic_standard"',
      '"i2","INV-2","2026-04-02","Client Two","DE",2500,0,"intra_eu_b2b"',
    ].join('\n')
    const imported = importFinanceData({ format: 'csv', kind: 'invoices', content: csv })
    assert.equal(imported.validCount, 2, JSON.stringify(imported.errors))
    assert.equal(imported.errorCount, 0)
    assert.equal((imported.rows[0] as { netAmount: number }).netAmount, 1000)

    const tooMany = Array.from({ length: 501 }, (_, i) => ({
      id: `i-${i}`,
      number: `INV-${i}`,
      date: '2026-04-01',
      customerName: 'Bulk Client',
      customerCountry: 'GB',
      netAmount: 100,
      vatRatePercent: 20,
      vatTreatment: 'domestic_standard',
    }))
    const tooManyRes = importFinanceData({ format: 'json', kind: 'invoices', content: JSON.stringify(tooMany) })
    assert.equal(tooManyRes.validCount, 0)
    assert.equal(tooManyRes.errorCount, 1)
    assert.match(tooManyRes.errors[0]?.message ?? '', /500|maximum|limit/i)
  })

  it('exports neutralized CSV and statutory country dialects', () => {
    const csv = exportFinanceDataToCsv(
      ['supplier', 'amount', 'note'],
      [{ supplier: '=EVIL()', amount: -42.5, note: 'hello, "world"' }],
    ).toString('utf8')
    assert.ok(csv.includes("'=EVIL()"))
    assert.ok(csv.includes('-42.5'))
    assert.ok(csv.includes('"hello, ""world"""'))

    const deHandler = createDefaultCountryFinanceRegistry().get('DE')
    const statutory = exportEntityDataset(
      deHandler,
      { ...SAMPLE_UK_DATASET, countryCode: 'DE' },
      'statutory_dialect',
      'statutory',
    )
    assert.ok(statutory.content.length > 0)
    assert.ok(statutory.filename.length > 0)
  })
})

describe('zero-Docker declarative input->output verification scripts', () => {
  it('verifies input->output row transformations and tax suite outputs with zero eval', () => {
    const inputRows = [
      { id: '1', netAmount: 1000, vatAmount: 200, grossAmount: 1200 },
      { id: '2', netAmount: 2500, vatAmount: 500, grossAmount: 3000 },
    ]
    const transformedRows = [
      { id: '1', netAmount: 1000, vatAmount: 200, grossAmount: 1200, vatCode: 'STD20' },
      { id: '2', netAmount: 2500, vatAmount: 500, grossAmount: 3000, vatCode: 'STD20' },
    ]
    const scriptText = [
      '# Verify input -> output transformation invariants',
      'assert count(output.rows) == count(input.rows)',
      'assert sum(output.rows.netAmount) ~= sum(input.rows.netAmount) tol 0.01',
      'assert sum(output.rows.grossAmount) ~= sum(input.rows.netAmount) + sum(input.rows.vatAmount) tol 0.01',
      'assert vat.netVatPayable ~= 37900 tol 0.01',
      'assert corporateTax.totalCorporateTax > 0',
    ].join('\n')

    const result = runFinanceVerificationScript({
      name: 'UK input-to-output transform proof',
      countryCode: 'GB',
      taxYear: 2026,
      scriptText,
      dataset: SAMPLE_UK_DATASET,
      inputRows,
      transformedRows,
    })
    assert.equal(result.passed, true, JSON.stringify(result.results))
    assert.equal(result.passedCount, 5)
    assert.equal(result.failedCount, 0)
  })

  it('catches transformation drift and rejects unsafe/forbidden constructs safely', () => {
    const drifted = runFinanceVerificationScript({
      name: 'Drift check',
      countryCode: 'GB',
      taxYear: 2026,
      dataset: SAMPLE_UK_DATASET,
      scriptText: 'assert sum(output.rows.netAmount) ~= sum(input.rows.netAmount) tol 0.01',
      inputRows: [{ netAmount: 1000 }],
      transformedRows: [{ netAmount: 950 }],
    })
    assert.equal(drifted.passed, false)
    assert.equal(drifted.failedCount, 1)

    const forbiddenSamples = [
      'assert input.__proto__ == 0',
      'assert input.constructor == 0',
      'assert eval(1) == 1',
      'assert process.env == 0',
      'assert require("fs") == 0',
      'console.log("pwned")',
    ]
    for (const bad of forbiddenSamples) {
      const res = runFinanceVerificationScript({
        name: 'Unsafe check',
        countryCode: 'GB',
        taxYear: 2026,
        dataset: SAMPLE_UK_DATASET,
        scriptText: bad,
      })
      assert.equal(res.passed, false, `Expected failure for: ${bad}`)
      assert.ok(res.results.some(r => !r.passed && Boolean(r.error)), `Expected explicit error for: ${bad}`)
    }
  })
})

describe('cross-model peer-weight adversarial reviewer', () => {
  it('selects a peer-weight model from a different model family across all providers', () => {
    assert.equal(inferModelFamily('anthropic', 'claude-opus-4-6'), 'anthropic')
    assert.equal(inferModelFamily('openai', 'gpt-5'), 'openai')
    assert.equal(inferModelFamily('google', 'gemini-2.5-pro'), 'google')
    assert.equal(inferModelFamily('xai', 'grok-4'), 'xai')

    const fromAnthropic = selectAdversarialReviewModel({
      provider: 'anthropic',
      model: 'claude-opus-4-6',
      tier: 'high',
    })
    assert.equal(fromAnthropic.crossFamily, true)
    assert.equal(fromAnthropic.sameWeightTier, true)
    assert.notEqual(fromAnthropic.reviewerFamily, 'anthropic')

    const fromOpenAi = selectAdversarialReviewModel({
      provider: 'openai',
      model: 'gpt-5-pro',
      tier: 'max',
    })
    assert.equal(fromOpenAi.crossFamily, true)
    assert.equal(fromOpenAi.sameWeightTier, true)
    assert.notEqual(fromOpenAi.reviewerFamily, 'openai')

    const closestFallback = selectAdversarialReviewModel(
      { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'max' },
      [
        { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'max' },
        { provider: 'openai', model: 'gpt-5', tier: 'high' },
      ],
    )
    assert.equal(closestFallback.crossFamily, true)
    assert.equal(closestFallback.sameWeightTier, false)
    assert.equal(closestFallback.reviewerModel.model, 'gpt-5')

    const singleFallback = selectAdversarialReviewModel(
      { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'high' },
      [{ provider: 'anthropic', model: 'claude-opus-4-6', tier: 'high' }],
    )
    assert.equal(singleFallback.crossFamily, false)
    assert.match(singleFallback.reason, /NOT active/i)
  })

  it('approves a clean UK tax pack and catches duplicates, entertainment VAT, bad rates, and total drift', () => {
    const clean = runAdversarialFinanceReview({
      countryCode: 'GB',
      taxYear: 2026,
      primaryModel: { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'high' },
      dataset: SAMPLE_UK_DATASET,
      identifiers: { vatNumber: 'GB123456789', companyRegistrationNumber: '12345678' },
      claimedTotals: { netVatPayable: 37_900 },
      scriptText: 'assert vat.netVatPayable ~= 37900 tol 0.01',
    })
    assert.equal(clean.verdict, 'APPROVED', JSON.stringify(clean.findings))
    assert.equal(clean.crossFamily, true)
    assert.equal(clean.sameWeightTier, true)
    assert.ok(clean.reviewerBrief.includes('APPROVED'))

    const tampered = runAdversarialFinanceReview({
      countryCode: 'GB',
      taxYear: 2026,
      primaryModel: { provider: 'openai', model: 'gpt-5', tier: 'high' },
      identifiers: { vatNumber: 'INVALID-VAT' },
      dataset: {
        ...SAMPLE_UK_DATASET,
        invoices: [
          ...SAMPLE_UK_DATASET.invoices,
          {
            id: 'inv-3',
            number: 'INV-2026-001',
            date: '2026-05-11',
            customerName: 'Dup Client',
            customerCountry: 'GB',
            netAmount: 5_000,
            vatRatePercent: 17.5,
            vatTreatment: 'domestic_standard',
          },
        ],
        receipts: [
          ...SAMPLE_UK_DATASET.receipts,
          {
            id: 'rcp-2',
            number: 'RCP-ENT-1',
            date: '2026-05-15',
            supplierName: 'Steakhouse Ltd',
            supplierCountry: 'GB',
            category: 'entertainment_non_deductible',
            netAmount: 1_000,
            vatRatePercent: 20,
            vatDeductiblePercent: 100,
            reverseCharge: false,
          },
        ],
      },
      claimedTotals: { netVatPayable: 100 },
    })
    assert.equal(tampered.verdict, 'NEEDS_CORRECTION')
    const codes = tampered.findings.map(d => d.code)
    assert.ok(codes.includes('DUPLICATE_INVOICE_NUMBER'), `Missing DUPLICATE_INVOICE_NUMBER in ${codes.join(',')}`)
    assert.ok(codes.includes('ENTERTAINMENT_VAT_DEDUCTED'), `Missing ENTERTAINMENT_VAT_DEDUCTED in ${codes.join(',')}`)
    assert.ok(codes.includes('NON_STATUTORY_VAT_RATE'), `Missing NON_STATUTORY_VAT_RATE in ${codes.join(',')}`)
    assert.ok(codes.includes('CLAIMED_TOTAL_MISMATCH'), `Missing CLAIMED_TOTAL_MISMATCH in ${codes.join(',')}`)
    assert.ok(
      codes.includes('INVALID_STATUTORY_IDENTIFIER'),
      `Missing INVALID_STATUTORY_IDENTIFIER in ${codes.join(',')}`,
    )
  })
})
