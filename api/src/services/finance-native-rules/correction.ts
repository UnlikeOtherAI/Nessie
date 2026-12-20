import {
  FINANCE_NATIVE_MONEY_POLICY_VERSION,
  FINANCE_NATIVE_CORRECTION_POLICY, FINANCE_NATIVE_NUMBERING_POLICY,
  FinanceNativeCorrectionRuleInputSchema, FinanceNativeCorrectionRuleResultSchema,
  type FinanceNativeCorrectionRuleResult, type FinanceNativeRuleFailure,
} from '@nessie/schemas/finance-native-rules'
import { type FinanceAcceptedLine } from '@nessie/schemas/finance-money'
import { calculateFinanceLineCredit } from '../finance-money/credit.js'
import { amountString, decimalUnits, FinanceMoneyError, minorAmount, roundHalfUp } from '../finance-money/exact.js'
import {
  FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM,
  FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH,
  FINANCE_NATIVE_RULES_V2_VERSION,
  getFinanceInvoicingJurisdiction,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import { evaluateFinanceNativeIssueRules } from './issue.js'
import { addYears, commitment, day, invalid, inVersion, refused, same, type Fail } from './common.js'

/** Positive credit magnitudes; no issue, allocation, refund, VAT-return or recovery effect is performed. */
export function evaluateFinanceNativeCorrectionRules(input: unknown): FinanceNativeCorrectionRuleResult {
  const parsed = FinanceNativeCorrectionRuleInputSchema.safeParse(input)
  if (!parsed.success) return invalid(parsed.error)
  const value = parsed.data
  const original = evaluateFinanceNativeIssueRules(value.original)
  if (original.status === 'refused') return refused(original.failures.map(failure =>
    ({ ...failure, path: ['original', ...failure.path] })))
  const { evidence } = original
  const failures: FinanceNativeRuleFailure[] = []
  const fail: Fail = (path, code) => { failures.push({ path, code }) }
  if (value.context.organizationId !== evidence.context.organizationId
    || value.context.teamId !== evidence.context.teamId)
    fail(['context'], 'scope_mismatch')
  if (value.originalDocument.issueDate !== evidence.issueDate)
    fail(['originalDocument', 'issueDate'], 'original_reference_invalid')
  if (value.correctionCase !== 'agreed_price_reduction') fail(['correctionCase'], 'correction_case_unsupported')
  if (!same(value.numbering.policy, FINANCE_NATIVE_NUMBERING_POLICY)
    || value.numbering.issuerId !== evidence.issuerReference.issuerId)
    fail(['numbering'], 'numbering_policy_mismatch')
  const isV2 = evidence.rulesVersion === FINANCE_NATIVE_RULES_V2_VERSION
  const spec = getFinanceInvoicingJurisdiction(evidence.country)
  const inCorrectionWindow = (d: string) => isV2
    ? d >= FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM && d <= FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH
    : inVersion(d)
  if (!inCorrectionWindow(value.issueDate)) fail(['issueDate'], 'date_outside_rules_version')
  if (value.eventDate < evidence.issueDate || value.issueDate < value.eventDate
    || (value.refundOrOffsetDate !== null && (value.refundOrOffsetDate < value.eventDate
      || value.refundOrOffsetDate > value.issueDate))) fail(['eventDate'], 'correction_dates_invalid')
  const vat = evidence.taxTreatment === 'domestic_standard' || evidence.taxTreatment === 'reduced'
  // The Czech event period sets a retention floor, not proof of recipient-availability efforts.
  const periodBasis = vat ? (evidence.country === 'GB' ? value.refundOrOffsetDate : value.eventDate) : null
  const recognitionDate = vat && evidence.country === 'GB' ? value.refundOrOffsetDate : null
  if (value.accountingPeriodEnd < value.issueDate || day(value.accountingPeriodEnd) - day(value.issueDate) > 366)
    fail(['accountingPeriodEnd'], 'retention_period_invalid')
  if ((periodBasis !== null && (!value.vatPeriodEnd || value.vatPeriodEnd < periodBasis
    || day(value.vatPeriodEnd) - day(periodBasis) > 92))
    || (periodBasis === null && value.vatPeriodEnd !== null))
    fail(['vatPeriodEnd'], 'retention_period_invalid')
  if (vat && (!value.vatStatusUnchanged || (value.original.facts.vatStatusValidThrough !== null
    && value.original.facts.vatStatusValidThrough < value.issueDate))) fail(['vatStatusUnchanged'], 'vat_status_unsupported')
  if (vat && evidence.country === 'GB' && value.refundOrOffsetDate !== null
    && day(value.issueDate) - day(value.refundOrOffsetDate) >= 14)
    fail(['issueDate'], 'issue_deadline_unsupported')
  if (vat && evidence.country === 'CZ') {
    if (day(value.issueDate) - day(value.eventDate) > 15) fail(['issueDate'], 'issue_deadline_unsupported')
    const lastYear = Number(evidence.supplyDate.slice(0, 4)) + 7
    if (value.eventDate > String(lastYear) + '-12-31') fail(['eventDate'], 'correction_window_unsupported')
  }
  const currency = evidence.calculation.currency
  const originals = evidence.calculation.lines
  const prior = new Map(value.priorCredits.map(line => [line.lineId, line]))
  const requested = new Map(value.lines.map(line => [line.lineId, line]))
  if (prior.size !== value.priorCredits.length || prior.size !== originals.length
    || originals.some(line => !prior.has(line.lineId)) || requested.size !== value.lines.length
    || [...requested.keys()].some(id => !originals.some(line => line.lineId === id)))
    fail(['lines'], 'correction_lines_invalid')
  if (failures.length) return refused(failures)
  const lines: FinanceAcceptedLine[] = []
  const lineParticulars = []
  const cumulativeCredits = []
  let net = 0n
  let tax = 0n
  let previousNet = 0n
  let previousTax = 0n
  let cumulativeNet = 0n
  let cumulativeTax = 0n
  const lineRateUnits = (lineId: string): bigint => {
    const orig = value.original.draft.lines.find(item => item.lineId === lineId)
    const rateStr = orig?.tax.value.mode === 'exclusive' ? orig.tax.value.components[0]?.ratePercent : undefined
    return rateStr ? decimalUnits(rateStr, 6) : 0n
  }
  const rateScale = 100_000_000n
  for (const [index, line] of originals.entries()) {
    const state = prior.get(line.lineId)
    if (!state) throw new Error('Validated correction state missing')
    const request = requested.get(line.lineId)
    const lineRate = lineRateUnits(line.lineId)
    try {
      const originalNet = minorAmount(currency, line.netAmount)
      const oldNet = minorAmount(currency, state.netAmount)
      const oldTaxes = new Map(state.taxComponents.map(component => [component.componentId,
        minorAmount(currency, component.amount)]))
      if (oldNet > originalNet) { fail(['priorCredits', index], 'correction_capacity_exceeded'); continue }
      if (oldTaxes.size !== state.taxComponents.length || oldTaxes.size !== line.taxComponents.length
        || line.taxComponents.some(component => !oldTaxes.has(component.componentId))) {
        fail(['priorCredits', index], 'correction_state_invalid'); continue
      }
      let valid = true
      for (const component of line.taxComponents) {
        const originalTax = minorAmount(currency, component.amount)
        const oldTax = oldTaxes.get(component.componentId) ?? 0n
        const expected = originalNet === 0n ? 0n : roundHalfUp(originalTax * oldNet, originalNet)
        if (oldTax > originalTax || oldTax !== expected) valid = false
        if (vat && oldNet > 0n && oldNet < originalNet && (oldTax !== roundHalfUp(oldNet * lineRate, rateScale)
          || originalTax - oldTax !== roundHalfUp((originalNet - oldNet) * lineRate, rateScale))) valid = false
      }
      if (!valid) { fail(['priorCredits', index], 'correction_state_invalid'); continue }
      let updated = state
      if (request) {
        const originalInput = value.original.draft.lines.find(item => item.lineId === line.lineId)
        if (!originalInput || decimalUnits(request.quantity, 6) !== decimalUnits(originalInput.quantity.value, 6)) {
          fail(['lines', value.lines.indexOf(request), 'quantity'], 'correction_lines_invalid'); continue
        }
        lineParticulars.push({ lineId: line.lineId, description: originalInput.description.value,
          quantity: request.quantity })
        const result = calculateFinanceLineCredit({ policyVersion: FINANCE_NATIVE_MONEY_POLICY_VERSION, currency,
          originalLine: line, creditedNetAmount: state.netAmount, creditedTaxComponents: state.taxComponents,
          netAmount: request.netAmount })
        const newNet = minorAmount(currency, result.cumulativeNetAmount)
        if (vat && newNet < originalNet) {
          const newTax = minorAmount(currency, result.cumulativeTaxComponents[0]?.amount ?? '0')
          const creditTax = minorAmount(currency, result.line.taxComponents[0]?.amount ?? '0')
          const remainingTax = minorAmount(currency, result.remainingTaxComponents[0]?.amount ?? '0')
          if (newTax !== roundHalfUp(newNet * lineRate, rateScale)
            || creditTax !== roundHalfUp(minorAmount(currency, request.netAmount) * lineRate, rateScale)
            || remainingTax !== roundHalfUp((originalNet - newNet) * lineRate, rateScale))
            fail(['lines', value.lines.indexOf(request)], 'correction_rounding_unsupported')
        }
        lines.push(result.line)
        updated = { lineId: line.lineId, netAmount: result.cumulativeNetAmount,
          taxComponents: result.cumulativeTaxComponents }
        net += minorAmount(currency, result.line.netAmount)
        tax += result.line.taxComponents.reduce((sum, component) => sum + minorAmount(currency, component.amount), 0n)
      }
      previousNet += oldNet
      previousTax += state.taxComponents.reduce((sum, component) =>
        sum + minorAmount(currency, component.amount), 0n)
      cumulativeNet += minorAmount(currency, updated.netAmount)
      cumulativeTax += updated.taxComponents.reduce((sum, component) =>
        sum + minorAmount(currency, component.amount), 0n)
      cumulativeCredits.push(updated)
    } catch (error) {
      const capacity = error instanceof FinanceMoneyError && error.code === 'capacity_exceeded'
      const basis = error instanceof FinanceMoneyError && error.code === 'unsupported_correction_basis'
      fail(capacity || basis ? ['lines', request ? value.lines.indexOf(request) : index] : ['priorCredits', index],
        capacity ? 'correction_capacity_exceeded' : basis ? 'correction_case_unsupported' : 'correction_state_invalid')
    }
  }
  if (vat && evidence.country === 'CZ' && !isV2) {
    const czRate = 21n
    const originalNet = minorAmount(currency, evidence.calculation.netAmount)
    const originalTax = minorAmount(currency, evidence.calculation.taxAmount)
    if (originalTax - previousTax !== roundHalfUp((originalNet - previousNet) * czRate, 100n)
      || originalTax - cumulativeTax !== roundHalfUp((originalNet - cumulativeNet) * czRate, 100n))
      fail(['lines'], 'correction_rounding_unsupported')
  }
  if (failures.length) return refused(failures)
  const accountingYears = spec?.retention.accountingYears ?? (evidence.country === 'GB' ? 6 : 5)
  const vatYears = spec?.retention.vatYears ?? (evidence.country === 'GB' ? 6 : 10)
  const retentionFloors = [evidence.minimumRetainThrough,
    addYears(value.accountingPeriodEnd, accountingYears)]
  if (value.vatPeriodEnd) retentionFloors.push(addYears(value.vatPeriodEnd, vatYears))
  if (value.retentionExtensionThrough) retentionFloors.push(value.retentionExtensionThrough)
  return FinanceNativeCorrectionRuleResultSchema.parse({ status: 'accepted',
    evidence, context: value.context, inputHash: commitment(value), inputHashVersion: 'native-rules-input-v1',
    originalDocument: value.originalDocument,
    correctionPolicy: FINANCE_NATIVE_CORRECTION_POLICY, reason: value.reason, correctionDate: value.eventDate,
    issueDate: value.issueDate, refundOrOffsetDate: value.refundOrOffsetDate,
    minimumRetainThrough: retentionFloors.sort().at(-1), legalHold: evidence.legalHold || value.legalHold,
    taxRecognitionPeriodPending: vat && recognitionDate === null,
    recognition: vat ? (evidence.country === 'GB' ? 'requires_refund_or_offset'
      : 'requires_recipient_availability_efforts') : 'commercial_only', displayDirection: 'reduction',
    lines, lineParticulars, cumulativeCredits, netAmount: amountString(currency, net),
    taxAmount: amountString(currency, tax),
    grossAmount: amountString(currency, net + tax),
  })
}
