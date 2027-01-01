import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { CountryTaxCalculationRequest } from '@nessie/schemas/finance-country-tax'
import {
  DEFAULT_PEER_MODEL_CATALOGUE,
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

  it('imports quoted CSV/JSON, round-trips reminder arrays, rejects duplicate headers, excess cols & >500 rows', () => {
    const csv = [
      'id,number,date,customerName,customerCountry,netAmount,vatRatePercent,vatTreatment',
      '"i1","INV-1","2026-04-01","Client One","GB",1000,20,"domestic_standard"',
      '"i2","INV-2","2026-04-02","Client Two","DE",2500,0,"intra_eu_b2b"',
    ].join('\n')
    const imported = importFinanceData({ format: 'csv', kind: 'invoices', content: csv })
    assert.equal(imported.validCount, 2, JSON.stringify(imported.errors))
    assert.equal(imported.errorCount, 0)
    assert.equal((imported.rows[0] as { netAmount: number }).netAmount, 1000)

    // P2.1: reminder array round-trips via pipe serialization
    const obCsv = exportFinanceDataToCsv(
      ['obligationCode', 'periodKey', 'title', 'category', 'dueDate', 'authority', 'reminderDaysBefore'],
      [{
        obligationCode: 'gb_vat_mtd',
        periodKey: '2026-Q2',
        title: 'UK VAT Q2',
        category: 'vat',
        dueDate: '2026-08-07',
        authority: 'HMRC',
        reminderDaysBefore: [30, 14, 7, 1],
      }],
    ).toString('utf8')
    assert.ok(obCsv.includes('30|14|7|1'))
    const obImported = importFinanceData({ format: 'csv', kind: 'obligations', content: obCsv })
    assert.equal(obImported.validCount, 1, JSON.stringify(obImported.errors))

    // P2.1: duplicate headers and excess row columns are rejected
    const dupHeader = importFinanceData({
      format: 'csv',
      kind: 'invoices',
      content: 'id,id,number\n1,2,INV-1',
    })
    assert.equal(dupHeader.validCount, 0)
    assert.ok(dupHeader.errors.length > 0)

    const excessCol = importFinanceData({
      format: 'csv',
      kind: 'invoices',
      content: 'id,number,date,customerName,customerCountry,netAmount,vatRatePercent,vatTreatment\n'
        + 'i1,INV-1,2026-04-01,Client,GB,100,20,domestic_standard,EXTRA',
    })
    assert.equal(excessCol.validCount, 0)
    assert.equal(excessCol.errorCount, 1)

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
  it('verifies input->output transforms, decimal half-up rounding, indexed paths & SHA-256 digests', () => {
    const inputRows = [
      { id: '1', netAmount: 1000, vatAmount: 200, grossAmount: 1200 },
      { id: '2', netAmount: 2500, vatAmount: 500, grossAmount: 3000 },
    ]
    const transformedRows = [
      { id: '1', netAmount: 1000, vatAmount: 200, grossAmount: 1200, vatCode: 'STD20' },
      { id: '2', netAmount: 2500, vatAmount: 500, grossAmount: 3000, vatCode: 'STD20' },
    ]
    const scriptText = [
      '# Verify input -> output transformation invariants & P2.2 rounding/indexing',
      'assert count(output.rows) == count(input.rows)',
      'assert sum(output.rows.netAmount) ~= sum(input.rows.netAmount) tol 0.01',
      'assert sum(output.rows.grossAmount) ~= sum(input.rows.netAmount) + sum(input.rows.vatAmount) tol 0.01',
      'assert round(1.005, 2) == 1.01',
      'assert round(0.3 - 0.195, 2) == 0.11',
      'assert invoices.0.netAmount == 200000',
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
    assert.equal(result.passedCount, 8)
    assert.equal(result.failedCount, 0)
    assert.equal(result.inputDigest.length, 64)
    assert.equal(result.outputDigest.length, 64)
    assert.notEqual(result.inputDigest, result.outputDigest)
  })

  it('rejects empty assertions, missing transformedRows, drift & unsafe constructs (P1.29)', () => {
    const emptyRes = runFinanceVerificationScript({
      name: 'Empty script',
      countryCode: 'GB',
      taxYear: 2026,
      dataset: SAMPLE_UK_DATASET,
      assertions: [],
    })
    assert.equal(emptyRes.passed, false)
    assert.equal(emptyRes.results[0]?.id, 'empty_assertions')

    const missingTransform = runFinanceVerificationScript({
      name: 'Missing transformedRows',
      countryCode: 'GB',
      taxYear: 2026,
      dataset: SAMPLE_UK_DATASET,
      scriptText: 'assert sum(output.rows.netAmount) ~= sum(input.rows.netAmount) tol 0.01',
    })
    assert.equal(missingTransform.passed, false)
    assert.match(missingTransform.results[0]?.error ?? '', /transformedRows/i)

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

describe('cross-model peer-weight adversarial reviewer (P0.4, P1.30, P2.3)', () => {
  it('separates canonical model family from hosting provider and refuses silent default fallback on []', () => {
    assert.equal(inferModelFamily('anthropic', 'claude-opus-4-6'), 'anthropic')
    assert.equal(inferModelFamily('vertex', 'claude-opus-4-6'), 'anthropic')
    assert.equal(inferModelFamily('bedrock', 'us.anthropic.claude-sonnet-4-6-v1:0'), 'anthropic')
    assert.equal(inferModelFamily('ledger-openai', 'gpt-5'), 'openai')
    assert.equal(inferModelFamily('google', 'gemini-2.5-pro'), 'google')
    assert.equal(inferModelFamily('xai', 'grok-4.7'), 'xai')
    assert.equal(inferModelFamily('openrouter', 'qwen/qwen-2.5-72b'), 'qwen')

    // P1.30: opaque deployment aliases on hosting/routing providers MUST return 'unknown'
    for (const host of ['azure', 'bedrock', 'vertex', 'openrouter', 'ledger', 'custom', 'openai-compatible']) {
      assert.equal(inferModelFamily(host, 'prod-finance-v2'), 'unknown')
    }
    const opaquePool = selectAdversarialReviewModel(
      { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'high' },
      [
        { provider: 'azure', model: 'prod-finance-v2', tier: 'high' },
        { provider: 'bedrock', model: 'prod-finance-v2', tier: 'high' },
        { provider: 'openai-compatible', model: 'finance-alias-1', tier: 'high' },
      ],
    )
    assert.equal(opaquePool.reviewerAvailable, false)
    assert.equal(opaquePool.reviewer, null)
    assert.equal(opaquePool.crossFamily, false)

    // Explicit empty availableModels MUST report unavailable (never invent an OpenAI reviewer!)
    const emptyPool = selectAdversarialReviewModel(
      { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'high' },
      [],
    )
    assert.equal(emptyPool.reviewerAvailable, false)
    assert.equal(emptyPool.crossFamily, false)

    // Explicit catalogue selects cross-family peer at matching weight tier
    const fromAnthropic = selectAdversarialReviewModel(
      { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'high' },
      DEFAULT_PEER_MODEL_CATALOGUE,
    )
    assert.equal(fromAnthropic.reviewerAvailable, true)
    assert.equal(fromAnthropic.crossFamily, true)
    assert.equal(fromAnthropic.sameWeightTier, true)
    assert.notEqual(fromAnthropic.reviewerFamily, 'anthropic')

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
  })

  it('returns PENDING_INDEPENDENT_REVIEW (never APPROVED without execution), scopes receipts by supplier & catches anomalies', () => {
    // Two different suppliers issuing receipt #001 are NOT duplicates (P2.3)
    const clean = runAdversarialFinanceReview({
      countryCode: 'GB',
      taxYear: 2026,
      primaryModel: { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'high' },
      availableModels: [
        { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'high' },
        { provider: 'openai', model: 'gpt-5', tier: 'high' },
      ],
      dataset: {
        ...SAMPLE_UK_DATASET,
        receipts: [
          ...SAMPLE_UK_DATASET.receipts,
          {
            id: 'rcp-sup-2',
            number: 'RCP-2026-001',
            date: '2026-05-14',
            supplierName: 'Different Supplier Ltd',
            supplierCountry: 'GB',
            category: 'operating_expense',
            netAmount: 1_000,
            vatRatePercent: 20,
            vatDeductiblePercent: 100,
            reverseCharge: false,
          },
        ],
      },
      identifiers: { vatNumber: 'GB999999973', companyRegistrationNumber: '12345678' },
      claimedTotals: { netVatPayable: 37_700 },
      scriptText: 'assert vat.netVatPayable ~= 37700 tol 0.01',
    })
    assert.equal(clean.verdict, 'PENDING_INDEPENDENT_REVIEW', JSON.stringify(clean.findings))
    assert.equal(clean.deterministicChecksPassed, true)
    assert.equal(clean.independentReviewExecuted, false)
    assert.equal(clean.reviewerAvailable, true)
    assert.equal(clean.crossFamily, true)
    assert.equal(clean.inputDigest.length, 64)
    assert.ok(!clean.findings.some(f => f.code === 'DUPLICATE_RECEIPT_NUMBER'))

    // Omitted availableModels reports reviewerAvailable: false & crossFamily: false
    const noPool = runAdversarialFinanceReview({
      countryCode: 'GB',
      taxYear: 2026,
      primaryModel: { provider: 'anthropic', model: 'claude-opus-4-6', tier: 'high' },
      dataset: SAMPLE_UK_DATASET,
      claimedTotals: { netVatPayable: 37_900 },
    })
    assert.equal(noPool.verdict, 'PENDING_INDEPENDENT_REVIEW')
    assert.equal(noPool.reviewerAvailable, false)
    assert.equal(noPool.crossFamily, false)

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
            id: 'rcp-ent',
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
    assert.ok(codes.includes('DUPLICATE_INVOICE_NUMBER'))
    assert.ok(codes.includes('ENTERTAINMENT_VAT_DEDUCTED'))
    assert.ok(codes.includes('NON_STATUTORY_VAT_RATE'))
    assert.ok(codes.includes('GB_VAT_CALCULATION_BLOCKED'))
    assert.equal(tampered.independentSummary, null)
    assert.equal(tampered.scriptResult, null)
    const wrongTotal = runAdversarialFinanceReview({
      countryCode: 'GB', taxYear: 2026, primaryModel: tampered.primaryModel,
      dataset: SAMPLE_UK_DATASET, claimedTotals: { netVatPayable: 100 },
    })
    assert.ok(wrongTotal.findings.some(f => f.code === 'CLAIMED_TOTAL_MISMATCH'))
    assert.ok(codes.includes('INVALID_STATUTORY_IDENTIFIER'))
  })
})
