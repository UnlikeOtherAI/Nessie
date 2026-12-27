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
  FINANCE_NATIVE_RULES_V2_VERSION,
  buildMandatoryStatutoryStatements,
  getFinanceInvoicingJurisdiction,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import { evaluateFinanceNativeIssueRules } from './issue.js'
import { addYears, commitment, creditDateInRules, day, invalid, refused, same, type Fail } from './common.js'
import {
  computeDomesticIssueDeadline,
  computeStatutoryRetentionFloor,
  convertExactLocalAmount,
  isNorthernIrelandDeliveryAddress,
  isStandalonePdfIssuePermitted,
} from './eu-uk-helpers.js'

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
  if (!isV2) {
    if (!creditDateInRules(evidence.rulesVersion, value.issueDate)) fail(['issueDate'], 'date_outside_rules_version')
  } else {
    if (!creditDateInRules(evidence.rulesVersion, value.eventDate)
      || !creditDateInRules(evidence.rulesVersion, value.issueDate)) {
      fail(['issueDate'], 'date_outside_rules_version')
    }
    // Enforce 2026+ national e-invoicing / e-reporting mandate at the credit note's own issue date
    // even when correcting a pre-mandate original invoice (e.g. FR Sep 2026 / Sep 2027 cohorts).
    if (spec) {
      const origFacts = value.original.facts
      const origDomestic = origFacts.debtorEstablishedCountryCode === evidence.country
        && origFacts.placeOfSupplyCountryCode === evidence.country
      if (!isStandalonePdfIssuePermitted(spec, {
        isDomestic: origDomestic,
        isVatRegistered: origFacts.vatStatus === 'registered' || origFacts.vatStatus === 'identified_person',
        isVatGroup: origFacts.regime === 'vat_group',
        issueDate: value.issueDate,
        enterpriseSizeTier: origFacts.enterpriseSizeTier,
      })) {
        fail(['issueDate'], 'e_invoicing_clearance_required')
      }
    }
  }
  if (value.eventDate < evidence.issueDate || value.issueDate < value.eventDate
    || (value.awarenessDate !== undefined
      && (value.awarenessDate < value.eventDate || value.awarenessDate > value.issueDate))
    || (value.refundOrOffsetDate !== null && (value.refundOrOffsetDate < value.eventDate
      || value.refundOrOffsetDate > value.issueDate))) fail(['eventDate'], 'correction_dates_invalid')
  const vat = evidence.taxTreatment === 'domestic_standard' || evidence.taxTreatment === 'reduced'
  const origVatStatus = value.original.facts.vatStatus
  const isVatRelevantSupply = vat || (
    isV2
    && (origVatStatus === 'registered' || origVatStatus === 'identified_person')
    && (evidence.taxTreatment === 'zero' || evidence.taxTreatment === 'reverse_charge')
  )
  // The Czech event period sets a retention floor, not proof of recipient-availability efforts.
  const periodBasis = !isVatRelevantSupply
    ? null
    : evidence.country === 'GB'
      ? (vat ? value.refundOrOffsetDate : (value.refundOrOffsetDate ?? value.eventDate))
      : value.eventDate
  const recognitionDate = vat && evidence.country === 'GB' ? value.refundOrOffsetDate : null
  if (value.accountingPeriodEnd < value.issueDate || day(value.accountingPeriodEnd) - day(value.issueDate) > 366)
    fail(['accountingPeriodEnd'], 'retention_period_invalid')
  const usesVatPeriodEnd = !isV2 || (spec?.retention.vatAnchor ?? 'vat_period_end') === 'vat_period_end'
  if (usesVatPeriodEnd) {
    if ((periodBasis !== null && (!value.vatPeriodEnd || value.vatPeriodEnd < periodBasis
      || day(value.vatPeriodEnd) - day(periodBasis) > 92))
      || (periodBasis === null && value.vatPeriodEnd !== null))
      fail(['vatPeriodEnd'], 'retention_period_invalid')
  }
  if (isVatRelevantSupply && (!value.vatStatusUnchanged || (value.original.facts.vatStatusValidThrough !== null
    && value.original.facts.vatStatusValidThrough < value.issueDate))) fail(['vatStatusUnchanged'], 'vat_status_unsupported')
  if (isVatRelevantSupply && evidence.country === 'GB') {
    // UK VAT Regulations 1995 Reg. 38(1B) governs decreases in consideration (agreed price reductions)
    // with a 14-day issue rule from refund/offset (VATA 1994 s.80's 4-year cap applies to error claims, not Reg. 38).
    if (vat && value.refundOrOffsetDate !== null && day(value.issueDate) - day(value.refundOrOffsetDate) >= 14) {
      fail(['issueDate'], 'issue_deadline_unsupported')
    }
  } else if (isVatRelevantSupply && evidence.country === 'CZ') {
    // Czech VAT Act § 42(9) applies the 7-calendar-year cutoff strictly to the correction event date;
    // § 45(1) then allows up to 15 calendar days to issue the corrective tax document.
    if (day(value.issueDate) - day(value.eventDate) > 15) fail(['issueDate'], 'issue_deadline_unsupported')
    const lastYear = Number(evidence.supplyDate.slice(0, 4)) + (spec?.retention.vatCorrectionWindowYears ?? 7)
    if (value.eventDate > String(lastYear) + '-12-31') fail(['eventDate'], 'correction_window_unsupported')
  } else if (isV2 && evidence.country === 'ES' && isVatRelevantSupply) {
    // Spanish RD 1619/2012 Art. 15(3) & LIVA Art. 80(1): promptness is measured from awarenessDate
    // (when the issuer learned of the Art. 80 event), while the 4-year outer limit runs from eventDate.
    const awarenessDate = value.awarenessDate ?? value.eventDate
    if (awarenessDate < value.eventDate || awarenessDate > value.issueDate) {
      fail(['awarenessDate'], 'correction_dates_invalid')
    }
    if (value.issueDate > awarenessDate) fail(['issueDate'], 'issue_deadline_unsupported')
    if (value.issueDate > addYears(value.eventDate, 4)) fail(['issueDate'], 'correction_window_unsupported')
  } else if (isV2 && spec && isVatRelevantSupply) {
    // Enforce statutory correction event-date cutoffs only where national law caps agreed price reductions,
    // and enforce each country's actual statutory issuance deadline
    // (e.g. BG Art. 115 five calendar days, PT five working days).
    if (spec.retention.vatCorrectionWindowYears !== undefined) {
      const maxEventDate = `${Number(evidence.supplyDate.slice(0, 4)) + spec.retention.vatCorrectionWindowYears}-12-31`
      if (value.eventDate > maxEventDate) fail(['eventDate'], 'correction_window_unsupported')
    }
    const creditDeadline = computeDomesticIssueDeadline(spec, value.eventDate, value.eventDate)
    if (value.issueDate > creditDeadline) fail(['issueDate'], 'issue_deadline_unsupported')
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

  const creditNetStr = amountString(currency, net)
  const creditTaxStr = amountString(currency, tax)
  const creditGrossStr = amountString(currency, net + tax)

  let minimumRetainThrough: string
  if (isV2 && spec) {
    const floor = computeStatutoryRetentionFloor(spec, {
      legalForm: value.original.facts.legalForm,
      vatStatus: value.original.facts.vatStatus,
      accountingPeriodEnd: value.accountingPeriodEnd,
      vatPeriodEnd: value.vatPeriodEnd,
      issueDate: value.issueDate,
      retentionExtensionThrough: value.retentionExtensionThrough,
    })
    minimumRetainThrough = [evidence.minimumRetainThrough, floor].sort().at(-1)!
  } else {
    const retentionFloors = [evidence.minimumRetainThrough,
      addYears(value.accountingPeriodEnd, evidence.country === 'GB' ? 6 : 5)]
    if (value.vatPeriodEnd) retentionFloors.push(addYears(value.vatPeriodEnd, evidence.country === 'GB' ? 6 : 10))
    if (value.retentionExtensionThrough) retentionFloors.push(value.retentionExtensionThrough)
    minimumRetainThrough = retentionFloors.sort().at(-1)!
  }

  // Country-scoped credit recognition: VAT-registered zero-rated and reverse-charge credits
  // remain statutory VAT credit notes (not commercial_only); Czech availability rules apply ONLY to CZ.
  const recognition = !isVatRelevantSupply
    ? 'commercial_only'
    : evidence.country === 'GB'
      ? (vat ? 'requires_refund_or_offset' : 'statutory_credit_note')
      : evidence.country === 'CZ'
        ? 'requires_recipient_availability_efforts'
        : 'statutory_credit_note'
  const taxRecognitionPeriodPending = isVatRelevantSupply && (
    evidence.country === 'CZ' || (vat && evidence.country === 'GB' && recognitionDate === null)
  )

  // Recompute credit-note local VAT adjustment via concordant cumulative differences under the original
  // pinned FX rate so partial credits telescope exactly to the original invoice's local VAT (zero rounding drift).
  let creditLocalVat: { currency: 'GBP' | 'EUR' | 'CZK' | 'DKK' | 'HUF' | 'PLN' | 'RON' | 'SEK'; netAmount: string; taxAmount: string } | null | undefined
  let creditMandatoryStatements: string[] | undefined
  if (isV2 && spec) {
    const origFx = value.original.facts.localTaxFx
    if (vat && evidence.localVat) {
      const localCurrency = evidence.localVat.currency
      if (currency !== localCurrency && origFx) {
        const prevLocalNet = previousNet === 0n
          ? 0n
          : minorAmount(
            localCurrency,
            convertExactLocalAmount(amountString(currency, previousNet), currency, localCurrency, origFx),
          )
        const cumLocalNet = minorAmount(
          localCurrency,
          convertExactLocalAmount(amountString(currency, cumulativeNet), currency, localCurrency, origFx),
        )
        const prevLocalTax = previousTax === 0n
          ? 0n
          : minorAmount(
            localCurrency,
            convertExactLocalAmount(amountString(currency, previousTax), currency, localCurrency, origFx),
          )
        const cumLocalTax = minorAmount(
          localCurrency,
          convertExactLocalAmount(amountString(currency, cumulativeTax), currency, localCurrency, origFx),
        )
        creditLocalVat = {
          currency: localCurrency,
          netAmount: amountString(localCurrency, cumLocalNet - prevLocalNet),
          taxAmount: amountString(localCurrency, cumLocalTax - prevLocalTax),
        }
      } else {
        creditLocalVat = { currency: localCurrency, netAmount: creditNetStr, taxAmount: creditTaxStr }
      }
    } else {
      creditLocalVat = null
    }
    const origFacts = value.original.facts
    const origIsDomestic = origFacts.debtorEstablishedCountryCode === spec.countryCode
      && origFacts.placeOfSupplyCountryCode === spec.countryCode
    const origIsIntraEu = spec.isEuMember && origFacts.debtorEstablishedCountryCode !== spec.countryCode
      && Boolean(getFinanceInvoicingJurisdiction(origFacts.debtorEstablishedCountryCode)?.isEuMember)
    const origIsNiToEuGoods = spec.countryCode === 'GB' && origFacts.territory === 'northern_ireland'
      && origFacts.supplyKind === 'goods'
      && Boolean(getFinanceInvoicingJurisdiction(origFacts.debtorEstablishedCountryCode)?.isEuMember)
    const origIsEuToNiGoods = spec.isEuMember && origFacts.supplyKind === 'goods'
      && isNorthernIrelandDeliveryAddress(value.original.draft.serviceLocation)
    const origSupplyContext =
      evidence.taxTreatment === 'domestic_standard' ? 'domestic_standard' as const
        : evidence.taxTreatment === 'reduced' ? 'domestic_reduced' as const
        : evidence.taxTreatment === 'reverse_charge' ? 'reverse_charge' as const
        : evidence.taxTreatment === 'out_of_scope' ? 'out_of_scope' as const
        : evidence.taxTreatment === 'non_registered_domestic' ? 'non_registered' as const
        : evidence.taxTreatment === 'zero'
          ? (origIsIntraEu || origIsNiToEuGoods || origIsEuToNiGoods ? 'intra_eu_goods' as const
            : origIsDomestic ? 'domestic_zero' as const : 'export_goods' as const)
          : undefined
    const fxRateText = origFx
      ? `${origFx.sourceUnits} ${origFx.sourceCurrency} = ${origFx.targetUnits} ${origFx.targetCurrency} (${origFx.sourceReference}, ${origFx.effectiveDate})`
      : undefined
    creditMandatoryStatements = buildMandatoryStatutoryStatements({
      countryCode: spec.countryCode,
      taxTreatment: evidence.taxTreatment,
      vatStatus: origFacts.vatStatus,
      legalForm: origFacts.legalForm,
      ...(origSupplyContext ? { supplyContext: origSupplyContext } : {}),
      disclosures: origFacts.statutoryDisclosures
        ?? (origFacts.czechRegisterEntry ? { registerEntry: origFacts.czechRegisterEntry } : null),
      localVatSummary: creditLocalVat && currency !== creditLocalVat.currency
        ? { ...creditLocalVat, fxRateText, isCreditNote: true }
        : null,
    })
  }

  return FinanceNativeCorrectionRuleResultSchema.parse({
    status: 'accepted',
    evidence, context: value.context, inputHash: commitment(value), inputHashVersion: 'native-rules-input-v1',
    originalDocument: value.originalDocument,
    correctionPolicy: FINANCE_NATIVE_CORRECTION_POLICY, reason: value.reason, correctionDate: value.eventDate,
    issueDate: value.issueDate, refundOrOffsetDate: value.refundOrOffsetDate,
    minimumRetainThrough, legalHold: evidence.legalHold || value.legalHold,
    taxRecognitionPeriodPending,
    recognition,
    displayDirection: 'reduction',
    lines, lineParticulars, cumulativeCredits,
    netAmount: creditNetStr,
    taxAmount: creditTaxStr,
    grossAmount: creditGrossStr,
    ...(creditLocalVat !== undefined ? { creditLocalVat } : {}),
    ...(creditMandatoryStatements !== undefined ? { creditMandatoryStatements } : {}),
  })
}
