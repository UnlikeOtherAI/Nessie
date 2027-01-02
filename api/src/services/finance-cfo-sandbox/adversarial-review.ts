import type {
  AdversarialFinding,
  AdversarialReviewReport,
  AdversarialReviewRequest,
  FinanceVerificationScriptResult,
} from '@nessie/schemas/finance-cfo-sandbox'
import type { CountryTaxCalculationResult } from '@nessie/schemas/finance-country-tax'
import {
  CFO_ADVERSARIAL_REVIEWER_PROMPT,
  selectAdversarialReviewModel,
} from '@nessie/team-admin'
import {
  createDefaultCountryFinanceRegistry,
  type CountryFinanceHandler,
  type CountryFinanceRegistry,
} from '../finance-country/index.js'
import {
  buildVerificationSummary,
  computeCanonicalDigest,
  evaluateVerificationAssertions,
} from './verification-runner.js'
import { GbVatInputError } from '../finance-country/gb-vat.js'

const TOTALS_TOLERANCE = 0.01

function findDuplicates(values: readonly string[]): string[] {
  const seen = new Set<string>()
  const dupes = new Set<string>()
  for (const raw of values) {
    const key = raw.trim().toUpperCase()
    if (!key) continue
    if (seen.has(key)) dupes.add(raw.trim())
    else seen.add(key)
  }
  return [...dupes]
}

function normalizeVatId(vat: string | null | undefined): string {
  if (!vat) return ''
  return vat.replace(/[\s.-]+/g, '').toUpperCase()
}

function findDuplicateReceipts(
  receipts: readonly {
    supplierName: string
    supplierCountry: string
    supplierVatNumber?: string | null
    number: string
  }[],
): string[] {
  const seen = new Set<string>()
  const dupes = new Set<string>()
  for (const receipt of receipts) {
    const num = receipt.number.trim().toUpperCase()
    if (!num) continue
    const supplier = receipt.supplierName.trim().toUpperCase()
    const country = receipt.supplierCountry.trim().toUpperCase()
    const vat = normalizeVatId(receipt.supplierVatNumber)
    const key = `${supplier}::${country}::${vat}::${num}`
    if (seen.has(key)) {
      const label = vat
        ? `${receipt.supplierName.trim()} (${country}, ${vat}) / ${receipt.number.trim()}`
        : `${receipt.supplierName.trim()} (${country}) / ${receipt.number.trim()}`
      dupes.add(label)
    } else {
      seen.add(key)
    }
  }
  return [...dupes]
}

function collectDeterministicFindings(
  request: AdversarialReviewRequest,
  handler: CountryFinanceHandler,
  result: CountryTaxCalculationResult | null,
  crossFamily: boolean,
  reviewerAvailable: boolean,
  selectionReason: string,
): AdversarialFinding[] {
  const findings: AdversarialFinding[] = []

  for (const num of findDuplicates(request.dataset.invoices.map(inv => inv.number))) {
    findings.push({
      severity: 'critical',
      code: 'DUPLICATE_INVOICE_NUMBER',
      message: `Duplicate invoice number detected: ${num}`,
      actual: num,
    })
  }

  for (const dup of findDuplicateReceipts(request.dataset.receipts)) {
    findings.push({
      severity: 'critical',
      code: 'DUPLICATE_RECEIPT_NUMBER',
      message: `Duplicate receipt number detected for supplier: ${dup}`,
      actual: dup,
    })
  }

  for (const receipt of request.dataset.receipts) {
    if (receipt.category === 'entertainment_non_deductible' && receipt.vatDeductiblePercent > 0) {
      findings.push({
        severity: 'warning',
        code: 'ENTERTAINMENT_VAT_DEDUCTED',
        message: `Receipt ${receipt.number} is non-deductible entertainment but claims `
          + `${receipt.vatDeductiblePercent}% VAT deduction.`,
        expected: 0,
        actual: receipt.vatDeductiblePercent,
      })
    }
  }

  const allowedRates = new Set<number>([
    handler.spec.vat.standardRate,
    ...handler.spec.vat.reducedRates,
    0,
  ])
  for (const invoice of request.dataset.invoices) {
    const isDomestic = invoice.vatTreatment === 'domestic_standard'
      || invoice.vatTreatment === 'domestic_reduced'
    if (isDomestic && !allowedRates.has(invoice.vatRatePercent)) {
      findings.push({
        severity: 'warning',
        code: 'NON_STATUTORY_VAT_RATE',
        message: `Domestic invoice ${invoice.number} uses VAT rate ${invoice.vatRatePercent}%, `
          + `which is outside ${handler.countryCode} allowed rates (${[...allowedRates].join(', ')}%).`,
        expected: [...allowedRates].join(', '),
        actual: invoice.vatRatePercent,
      })
    }
  }

  for (const check of result?.identifierChecks ?? handler.validateIdentifiers(request.identifiers ?? {})) {
    if (!check.valid) {
      findings.push({
        severity: 'critical',
        code: 'INVALID_STATUTORY_IDENTIFIER',
        message: check.reason
          ? `Invalid ${check.kind} (${check.value}): ${check.reason}`
          : `Invalid ${check.kind}: ${check.value}`,
        actual: check.value,
      })
    }
  }

  if (request.claimedTotals && result) {
    const checks: readonly {
      key: keyof NonNullable<AdversarialReviewRequest['claimedTotals']>
      expected: number
    }[] = [
      { key: 'netVatPayable', expected: result.vat.netVatPayable },
      { key: 'totalCorporateTax', expected: result.corporateTax.totalCorporateTax },
      { key: 'totalEmployeeIncomeTax', expected: result.payroll.totalEmployeeIncomeTax },
      { key: 'totalEmployerCost', expected: result.payroll.totalEmployerCost },
      { key: 'dividendTaxWithheld', expected: result.personalAndDistribution.dividendTaxWithheld },
    ]
    for (const check of checks) {
      const claimed = request.claimedTotals[check.key]
      if (claimed === undefined) continue
      if (Math.abs(claimed - check.expected) > TOTALS_TOLERANCE) {
        findings.push({
          severity: 'critical',
          code: 'CLAIMED_TOTAL_MISMATCH',
          message: `Claimed ${check.key} (${claimed}) differs from independent recomputation `
            + `(${check.expected}) by more than ${TOTALS_TOLERANCE}.`,
          expected: check.expected,
          actual: claimed,
        })
      }
    }
  }

  if (!crossFamily) {
    findings.push({
      severity: reviewerAvailable ? 'info' : 'warning',
      code: 'NON_CROSS_FAMILY_REVIEWER',
      message: selectionReason,
    })
  }

  return findings
}

function buildReviewerBrief(
  request: AdversarialReviewRequest,
  summary: AdversarialReviewReport['independentSummary'],
  findings: readonly AdversarialFinding[],
  scriptResult: FinanceVerificationScriptResult | null,
  primaryLabel: string,
  reviewerLabel: string,
  deterministicChecksPassed: boolean,
  reviewerAvailable: boolean,
): string {
  const findingLines = findings.length === 0
    ? ['- No deterministic discrepancies detected. Perform independent check against raw records.']
    : findings.map(f => `- [${f.severity.toUpperCase()}] ${f.code}: ${f.message}`)
  const scriptSection = scriptResult
    ? [
      `Verification Script: ${scriptResult.passed ? 'PASSED' : 'FAILED'} `
        + `(${scriptResult.passedCount}/${scriptResult.totalCount} passed)`,
    ]
    : ['Verification Script: none provided']
  const statusLine = deterministicChecksPassed
    ? 'Pre-check Status: PENDING_INDEPENDENT_REVIEW '
      + '(deterministic checks passed; independent model review has NOT been executed yet).'
    : 'Pre-check Status: NEEDS_CORRECTION '
      + '(critical deterministic discrepancies found; independent model review has NOT been executed yet).'
  const reviewerAvailabilityLine = reviewerAvailable
    ? `Selected Independent Reviewer: ${reviewerLabel}`
    : `Reviewer Availability: UNAVAILABLE (${reviewerLabel} is not an independent reviewer).`

  return [
    CFO_ADVERSARIAL_REVIEWER_PROMPT,
    '',
    statusLine,
    `Jurisdiction: ${request.countryCode} | Tax Year: ${request.taxYear}`,
    `Primary Model: ${primaryLabel} | Reviewer Model: ${reviewerLabel}`,
    reviewerAvailabilityLine,
    `Records: ${request.dataset.invoices.length} invoices, `
      + `${request.dataset.receipts.length} receipts, ${request.dataset.employees.length} employees`,
    '',
    ...(summary ? [
      'Independent Recomputation Summary:',
      `- netVatPayable: ${summary.netVatPayable}`,
      `- totalCorporateTax: ${summary.totalCorporateTax}`,
      `- totalEmployeeIncomeTax: ${summary.totalEmployeeIncomeTax}`,
      `- totalEmployerCost: ${summary.totalEmployerCost}`,
      `- totalEmployeeNetPay: ${summary.totalEmployeeNetPay}`,
      `- dividendTaxWithheld: ${summary.dividendTaxWithheld}`,
    ] : ['Totals withheld. Fix VAT input errors before checking any claimed totals.']),
    ...scriptSection,
    '',
    'Deterministic Audit Findings:',
    ...findingLines,
    '',
    'Action Required for Independent Reviewer:',
    '- Recompute all totals from raw records, verify tax rules and effective dates, and check source evidence.',
    '- Do not treat this deterministic pre-check as approval.',
  ].join('\n')
}

export function runAdversarialFinanceReview(
  request: AdversarialReviewRequest,
  registry: CountryFinanceRegistry = createDefaultCountryFinanceRegistry(),
): AdversarialReviewReport {
  const selection = selectAdversarialReviewModel(
    request.primaryModel,
    request.availableModels ?? [],
  )
  const handler = registry.get(request.countryCode)
  let result: CountryTaxCalculationResult | null = null
  let blocked: GbVatInputError | undefined
  try {
    result = handler.calculateTaxSuite({
      ...request.dataset, countryCode: request.countryCode, taxYear: request.taxYear,
    }, request.identifiers).result
  } catch (error) {
    if (!(error instanceof GbVatInputError)) throw error
    blocked = error
  }

  const inputDigest = computeCanonicalDigest({
    countryCode: request.countryCode,
    taxYear: request.taxYear,
    dataset: request.dataset,
    claimedTotals: request.claimedTotals ?? null,
    identifiers: request.identifiers ?? null,
  })
  const findings = collectDeterministicFindings(
    request,
    handler,
    result,
    selection.crossFamily,
    selection.reviewerAvailable,
    selection.reason,
  )

  if (blocked) findings.push({
    severity: 'critical', code: 'GB_VAT_CALCULATION_BLOCKED', message: blocked.message,
  })
  let scriptResult: FinanceVerificationScriptResult | null = null
  if (result && (request.scriptText || (request.assertions && request.assertions.length > 0))) {
    const start = performance.now()
    const assertionResults = evaluateVerificationAssertions(
      {
        name: `adversarial-review-${request.countryCode}-${request.taxYear}`,
        countryCode: request.countryCode,
        taxYear: request.taxYear,
        dataset: request.dataset,
        ...(request.assertions ? { assertions: request.assertions } : {}),
        ...(request.scriptText ? { scriptText: request.scriptText } : {}),
      },
      result,
    )
    const passedCount = assertionResults.filter(r => r.passed).length
    const failedCount = assertionResults.length - passedCount
    const summary = buildVerificationSummary(result)
    scriptResult = {
      name: `adversarial-review-${request.countryCode}-${request.taxYear}`,
      countryCode: request.countryCode,
      taxYear: request.taxYear,
      passed: failedCount === 0 && passedCount > 0,
      passedCount,
      failedCount,
      totalCount: assertionResults.length,
      durationMs: Number((performance.now() - start).toFixed(3)),
      results: assertionResults,
      summary,
      inputDigest,
      outputDigest: computeCanonicalDigest({ summary }),
    }

    for (const assertion of assertionResults) {
      if (!assertion.passed) {
        findings.push({
          severity: 'critical',
          code: 'VERIFICATION_ASSERTION_FAILED',
          message: assertion.error
            ? `Assertion "${assertion.label}" failed: ${assertion.error}`
            : `Assertion "${assertion.label}" failed (expected ${assertion.expected}, `
              + `actual ${assertion.actual}).`,
          ...(assertion.expected !== null ? { expected: assertion.expected } : {}),
          ...(assertion.actual !== null ? { actual: assertion.actual } : {}),
        })
      }
    }
  }

  const independentSummary = result && {
    netVatPayable: result.vat.netVatPayable,
    totalCorporateTax: result.corporateTax.totalCorporateTax,
    totalEmployeeIncomeTax: result.payroll.totalEmployeeIncomeTax,
    totalEmployerCost: result.payroll.totalEmployerCost,
    totalEmployeeNetPay: result.payroll.totalEmployeeNetPay,
    dividendTaxWithheld: result.personalAndDistribution.dividendTaxWithheld,
  }

  const deterministicChecksPassed = !findings.some(f => f.severity === 'critical')
  const verdict = deterministicChecksPassed ? 'PENDING_INDEPENDENT_REVIEW' : 'NEEDS_CORRECTION'
  const primaryLabel = `${selection.primaryModel.provider}/${selection.primaryModel.model}`
  const reviewerLabel = `${selection.reviewerModel.provider}/${selection.reviewerModel.model}`
  const reviewerBrief = buildReviewerBrief(
    request,
    independentSummary,
    findings,
    scriptResult,
    primaryLabel,
    reviewerLabel,
    deterministicChecksPassed,
    selection.reviewerAvailable,
  )

  return {
    verdict,
    deterministicChecksPassed,
    independentReviewExecuted: false,
    reviewerAvailable: selection.reviewerAvailable,
    inputDigest,
    engineVersion: result?.legislationVersion ?? handler.spec.legislationVersion,
    primaryModel: selection.primaryModel,
    reviewerModel: selection.reviewerModel,
    crossFamily: selection.crossFamily,
    sameWeightTier: selection.sameWeightTier,
    modelSelectionReason: selection.reason,
    findings,
    scriptResult,
    independentSummary,
    reviewerBrief,
  }
}
