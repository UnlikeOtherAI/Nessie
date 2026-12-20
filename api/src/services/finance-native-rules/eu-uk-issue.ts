import { isDeepStrictEqual } from 'node:util'
import {
  FINANCE_NATIVE_MONEY_POLICY_VERSION,
  FINANCE_NATIVE_NUMBERING_POLICY,
  FINANCE_NATIVE_EU_UK_ISSUER_RULESETS,
  FinanceNativeIssueRuleResultSchema,
  type FinanceNativeIssueRuleInput,
  type FinanceNativeIssueRuleResult,
  type FinanceNativeRuleFailure,
} from '@nessie/schemas/finance-native-rules'
import {
  FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM,
  FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH,
  FINANCE_NATIVE_RULES_V2_VERSION,
  FINANCE_NATIVE_RULE_V2_SOURCE_DATE,
  buildMandatoryStatutoryStatements,
  getFinanceInvoicingJurisdiction,
  isEuMemberCountry,
  type FinanceInvoicingJurisdictionSpec,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import { financeCurrencyCatalogueFor, type FinanceCurrency } from '@nessie/schemas/finance-money'
import { createDefaultCountryFinanceRegistry } from '../finance-country/index.js'
import { calculateFinanceInvoice } from '../finance-money/invoice.js'
import { amountString, decimalUnits, getFinanceCurrencyPrecision, minorAmount, roundHalfUp } from '../finance-money/exact.js'
import { addYears, commitment, day, refused, same, type Fail } from './common.js'

const inV2Window = (value: string): boolean =>
  value >= FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM && value <= FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH

const countryRegistry = createDefaultCountryFinanceRegistry()

const fifteenthOfNextMonth = (isoDate: string): string => {
  const [yStr, mStr] = isoDate.split('-')
  const year = Number(yStr)
  const month = Number(mStr)
  const nextYear = month === 12 ? year + 1 : year
  const nextMonth = month === 12 ? 1 : month + 1
  return `${String(nextYear).padStart(4, '0')}-${String(nextMonth).padStart(2, '0')}-15`
}

function convertExactLocalAmount(
  amount: string,
  sourceCurrency: FinanceCurrency,
  targetCurrency: FinanceCurrency,
  fx: NonNullable<FinanceNativeIssueRuleInput['facts']['localTaxFx']>,
): string {
  const srcPrecision = getFinanceCurrencyPrecision(sourceCurrency)
  const dstPrecision = getFinanceCurrencyPrecision(targetCurrency)
  const srcMinor = minorAmount(sourceCurrency, amount)
  const srcUnits = BigInt(fx.sourceUnits)
  const dstUnitsScaled = decimalUnits(fx.targetUnits, 8)
  const numerator = srcMinor * dstUnitsScaled * (10n ** BigInt(dstPrecision))
  const denominator = srcUnits * (10n ** BigInt(8 + srcPrecision))
  return amountString(targetCurrency, roundHalfUp(numerator, denominator))
}

function verifyCountryVatId(countryCode: string, value: string): boolean {
  const spec = getFinanceInvoicingJurisdiction(countryCode)
  if (!spec) return false
  if (!new RegExp(spec.vat.vatPattern).test(value)) return false
  const handler = countryRegistry.get(spec.countryCode)
  const checks = handler.validateIdentifiers({ vatNumber: value })
  return checks.every(check => check.valid)
}

function validateV2Particulars(
  input: FinanceNativeIssueRuleInput,
  spec: FinanceInvoicingJurisdictionSpec,
  fail: Fail,
): void {
  const { context, issuer, draft, facts, numbering } = input
  const country = spec.countryCode
  const ref = issuer.reference
  if (ref.organizationId !== context.organizationId || ref.teamId !== context.teamId
    || draft.billTo.reference.organizationId !== context.organizationId
    || draft.billTo.reference.teamId !== context.teamId) {
    fail(['context'], 'scope_mismatch')
  }
  const inspectSources = (value: unknown, path: (string | number)[]): void => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach((item, index) => inspectSources(item, [...path, index])); return }
    const object = value as Record<string, unknown>
    if (object.kind === 'crm') {
      const source = object.reference as { organizationId: string; teamId: string }
      if (source.organizationId !== context.organizationId || source.teamId !== context.teamId) {
        fail(path, 'scope_mismatch')
      }
    }
    for (const [key, child] of Object.entries(object)) inspectSources(child, [...path, key])
  }
  inspectSources(draft, ['draft'])

  const business = issuer.business
  const address = business.postalAddress
  if (!business.legalName?.trim()) fail(['issuer', 'business', 'legalName'], 'issuer_incomplete')
  if (!address || !address.lines?.length || !address.lines.every(line => line.trim())
    || !address.locality || !address.postalCode || address.countryCode !== country) {
    fail(['issuer', 'business', 'postalAddress'], 'issuer_incomplete')
  }
  if (!spec.legalForms.includes(facts.legalForm)) fail(['facts', 'legalForm'], 'legal_form_unsupported')
  if (!spec.allowedTerritories.includes(facts.territory)) fail(['facts', 'territory'], 'scenario_unsupported')

  const isCorporate = spec.corporateLegalForms.includes(facts.legalForm)
  const disclosures = facts.statutoryDisclosures ?? null
  const registerEntry = disclosures?.registerEntry ?? facts.czechRegisterEntry

  if (isCorporate && spec.companyRegister.registrationRequiredForCorporate) {
    const scheme = spec.companyRegister.registrationScheme
    const matches = business.registrations.filter(item => item.scheme === scheme)
    const pattern = new RegExp(spec.companyRegister.registrationPattern, 'i')
    if (matches.length !== 1 || !pattern.test(matches[0]?.value ?? '')) {
      fail(['issuer', 'business', 'registrations'], 'registration_invalid')
    } else {
      const handler = countryRegistry.get(country)
      const checks = handler.validateIdentifiers({ companyRegistrationNumber: matches[0]!.value })
      if (checks.some(check => !check.valid)) fail(['issuer', 'business', 'registrations'], 'registration_invalid')
    }
    for (const reqField of spec.companyRegister.requiredCorporateStatutoryFields) {
      if (reqField === 'register_entry' && !registerEntry) fail(['facts', 'statutoryDisclosures', 'registerEntry'], 'registration_invalid')
      if (reqField === 'place_of_registration' && !disclosures?.placeOfRegistration) {
        fail(['facts', 'statutoryDisclosures', 'placeOfRegistration'], 'issuer_incomplete')
      }
      if (reqField === 'managing_directors' && !disclosures?.managingDirectors) {
        fail(['facts', 'statutoryDisclosures', 'managingDirectors'], 'issuer_incomplete')
      }
      if (reqField === 'share_capital' && !disclosures?.shareCapital) {
        fail(['facts', 'statutoryDisclosures', 'shareCapital'], 'issuer_incomplete')
      }
      if (reqField === 'late_payment_terms' && !disclosures?.latePaymentTerms) {
        fail(['facts', 'statutoryDisclosures', 'latePaymentTerms'], 'due_terms_required')
      }
      if (reqField === 'tax_office' && !disclosures?.taxOffice) {
        fail(['facts', 'statutoryDisclosures', 'taxOffice'], 'issuer_incomplete')
      }
      if (reqField === 'accounting_responsibility_reference' && !facts.accountingResponsibilityReference) {
        fail(['facts', 'accountingResponsibilityReference'], 'responsibility_reference_required')
      }
    }
  }

  const recipient = draft.billTo.commercial
  if (draft.billTo.role !== 'business' || !recipient.legalName?.value.trim()) {
    fail(['draft', 'billTo', 'commercial', 'legalName'], 'recipient_incomplete')
  }
  const recipientAddress = recipient.address
  if (!recipientAddress || !recipientAddress.lines.every(line => line.value.trim())
    || !recipientAddress.locality?.value.trim() || !recipientAddress.postalCode?.value.trim()) {
    fail(['draft', 'billTo', 'commercial', 'address'], 'recipient_incomplete')
  } else if (recipientAddress.countryCode.value !== facts.debtorEstablishedCountryCode) {
    fail(['draft', 'billTo', 'commercial', 'address', 'countryCode'], 'recipient_incomplete')
  }

  if (facts.recipientTaxIdentifier.status === 'unknown') {
    fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
  }
  if (facts.recipientTaxIdentifier.status === 'allocated'
    && recipient.taxIdentifier?.value !== facts.recipientTaxIdentifier.value) {
    fail(['draft', 'billTo', 'commercial', 'taxIdentifier'], 'recipient_tax_identifier_missing')
  }
  if (facts.recipientTaxIdentifier.status === 'not_allocated' && recipient.taxIdentifier) {
    fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
  }

  const intent = draft.issuerIntent
  if ((intent.legalName && intent.legalName.value !== business.legalName)
    || (intent.taxIdentifier && !business.taxRegistrations.some(item => item.value === intent.taxIdentifier?.value))
    || (intent.registration && !business.registrations.some(item => item.value === intent.registration?.value))) {
    fail(['draft', 'issuerIntent'], 'issuer_intent_mismatch')
  }
  if (intent.address) {
    const expected = { lines: address?.lines, locality: address?.locality, region: address?.region,
      postalCode: address?.postalCode, countryCode: address?.countryCode }
    const entered = { lines: intent.address.lines.map(line => line.value), locality: intent.address.locality?.value,
      region: intent.address.region?.value, postalCode: intent.address.postalCode?.value,
      countryCode: intent.address.countryCode.value }
    if (!same(expected, entered)) fail(['draft', 'issuerIntent', 'address'], 'issuer_intent_mismatch')
  }
  if (numbering.issuerId !== ref.issuerId || !same(numbering.policy, FINANCE_NATIVE_NUMBERING_POLICY)) {
    fail(['numbering'], 'numbering_policy_mismatch')
  }

  if (facts.issuerEstablishedCountryCode !== country) fail(['facts', 'issuerEstablishedCountryCode'], 'domestic_facts_required')
  if (facts.recipientKind !== 'business') fail(['facts', 'recipientKind'], 'scenario_unsupported')
  if (!['goods', 'services'].includes(facts.supplyKind)) fail(['facts', 'supplyKind'], 'scenario_unsupported')
  if (facts.supplyStatus !== 'completed') fail(['facts', 'supplyStatus'], 'scenario_unsupported')
  if (facts.regime !== 'ordinary') fail(['facts', 'regime'], 'scenario_unsupported')
  if (facts.earlierPaymentOrInvoice) fail(['facts', 'earlierPaymentOrInvoice'], 'scenario_unsupported')

  const issueDate = draft.issueDate?.value
  if (!issueDate) { fail(['draft', 'issueDate'], 'issue_date_invalid'); return }
  if (!inV2Window(issueDate)) fail(['draft', 'issueDate'], 'date_outside_rules_version')
  if (!inV2Window(facts.supplyDate)) fail(['facts', 'supplyDate'], 'date_outside_rules_version')
  const lag = day(issueDate) - day(facts.supplyDate)
  if (lag < 0) fail(['draft', 'issueDate'], 'issue_date_invalid')

  const chargesVat = facts.taxTreatment === 'domestic_standard' || facts.taxTreatment === 'reduced'
  const basis = facts.ukTaxPointBasis
  if (country === 'GB' && chargesVat) {
    if (!basis || basis.method !== 'invoice_within_14_days' || basis.validFrom > facts.supplyDate
      || (basis.validThrough !== null && basis.validThrough < issueDate)) {
      fail(['facts', 'ukTaxPointBasis'], 'tax_point_basis_unsupported')
    }
  } else if (basis !== null) {
    fail(['facts', 'ukTaxPointBasis'], 'tax_point_basis_unsupported')
  }
  const expectedPoint = chargesVat ? (country === 'GB' && lag <= 14 ? issueDate : facts.supplyDate) : null
  if (facts.taxPointDate !== expectedPoint) fail(['facts', 'taxPointDate'], 'tax_point_mismatch')

  const isIntraEu = spec.isEuMember && isEuMemberCountry(facts.debtorEstablishedCountryCode)
    && facts.debtorEstablishedCountryCode !== country
  if (isIntraEu && spec.issueDeadline.intraEuFollowMonthDay) {
    if (issueDate > fifteenthOfNextMonth(facts.supplyDate)) fail(['draft', 'issueDate'], 'issue_deadline_unsupported')
  } else if (chargesVat && spec.issueDeadline.domesticB2bMaxDays !== null && lag > spec.issueDeadline.domesticB2bMaxDays) {
    fail(['draft', 'issueDate'], 'issue_deadline_unsupported')
  }

  if (facts.vatStatusValidFrom > (expectedPoint ?? facts.supplyDate) || facts.vatStatusValidFrom > issueDate
    || facts.vatStatusValidFrom > facts.supplyDate) {
    fail(['facts', 'vatStatusValidFrom'], 'vat_status_dates_invalid')
  }
  if (facts.vatStatusValidThrough !== null && (facts.vatStatusValidThrough < issueDate
    || facts.vatStatusValidThrough < facts.supplyDate)) {
    fail(['facts', 'vatStatusValidThrough'], 'vat_status_dates_invalid')
  }
  if (facts.dueDateBasis !== 'agreed_date') fail(['facts', 'dueDateBasis'], 'due_terms_required')
  if (!draft.dueDate) fail(['draft', 'dueDate'], 'due_terms_required')
  else if (day(draft.dueDate.value) < day(issueDate) || day(draft.dueDate.value) - day(issueDate) > 365) {
    fail(['draft', 'dueDate'], 'due_terms_unsupported')
  }
  if (!draft.terms?.value.trim()) fail(['draft', 'terms'], 'due_terms_required')
  if (!facts.electronicRecipientAgreement) fail(['facts', 'electronicRecipientAgreement'], 'electronic_agreement_required')
  if (facts.plannedAvailabilityDate !== issueDate) fail(['facts', 'plannedAvailabilityDate'], 'availability_date_mismatch')
  if (facts.accountingPeriodEnd < issueDate || day(facts.accountingPeriodEnd) - day(issueDate) > 366) {
    fail(['facts', 'accountingPeriodEnd'], 'retention_period_invalid')
  }
  if (chargesVat && (!facts.vatPeriodEnd || facts.vatPeriodEnd < (expectedPoint ?? issueDate)
    || day(facts.vatPeriodEnd) - day(expectedPoint ?? issueDate) > 92)) {
    fail(['facts', 'vatPeriodEnd'], 'retention_period_invalid')
  }
}

export function evaluateFinanceNativeEuUkV2IssueRules(
  value: FinanceNativeIssueRuleInput,
  spec: FinanceInvoicingJurisdictionSpec,
): FinanceNativeIssueRuleResult {
  const { issuer, facts, draft, calculation } = value
  const country = spec.countryCode
  const failures: FinanceNativeRuleFailure[] = []
  const fail: Fail = (path, code) => { failures.push({ path, code }) }

  const ruleset = FINANCE_NATIVE_EU_UK_ISSUER_RULESETS.find(rule => rule.issuingCountryCode === country)
  if (!ruleset) throw new Error(`Missing EU/UK v2 ruleset for ${country}`)
  if (draft.currency && !ruleset.supportedCurrencyCodes.includes(draft.currency.value)) {
    fail(['draft', 'currency'], 'scenario_unsupported')
  }
  if (!same(issuer.ruleset, ruleset.reference)) fail(['issuer', 'ruleset'], 'ruleset_mismatch')
  if (!same(issuer.retentionPolicy, ruleset.retentionPolicy)) fail(['issuer', 'retentionPolicy'], 'retention_policy_mismatch')

  validateV2Particulars(value, spec, fail)

  const treatment = facts.taxTreatment
  if (treatment === 'unknown') fail(['facts', 'taxTreatment'], 'tax_treatment_unsupported')

  const isDomestic = facts.debtorEstablishedCountryCode === country && facts.placeOfSupplyCountryCode === country
  const isIntraEu = spec.isEuMember && isEuMemberCountry(facts.debtorEstablishedCountryCode)
    && facts.debtorEstablishedCountryCode !== country
  const chargesVat = treatment === 'domestic_standard' || treatment === 'reduced'

  if ((chargesVat || treatment === 'non_registered_domestic') && !isDomestic) {
    fail(['facts', 'debtorEstablishedCountryCode'], 'domestic_facts_required')
  }
  if (treatment === 'reverse_charge') {
    if (!isIntraEu && !isDomestic) fail(['facts', 'placeOfSupplyCountryCode'], 'scenario_unsupported')
    if (isIntraEu && facts.placeOfSupplyCountryCode !== facts.debtorEstablishedCountryCode) {
      fail(['facts', 'placeOfSupplyCountryCode'], 'scenario_unsupported')
    }
    if (facts.recipientTaxIdentifier.status !== 'allocated') {
      fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
    } else if (isIntraEu && !verifyCountryVatId(facts.debtorEstablishedCountryCode, facts.recipientTaxIdentifier.value)) {
      fail(['facts', 'recipientTaxIdentifier'], 'registration_invalid')
    }
  }
  if (treatment === 'out_of_scope' && isDomestic) fail(['facts', 'placeOfSupplyCountryCode'], 'scenario_unsupported')
  if (treatment === 'zero') {
    if (isIntraEu && facts.supplyKind === 'goods') {
      if (facts.recipientTaxIdentifier.status !== 'allocated'
        || !verifyCountryVatId(facts.debtorEstablishedCountryCode, facts.recipientTaxIdentifier.value)) {
        fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
      }
    } else if (isDomestic && !spec.vat.zeroRatePermitted) {
      fail(['facts', 'taxTreatment'], 'tax_treatment_unsupported')
    }
  }

  const requiresVatReg = chargesVat || (treatment === 'reverse_charge' && isIntraEu)
    || (treatment === 'zero' && isIntraEu)
  if (treatment === 'non_registered_domestic') {
    if (facts.vatStatus !== 'non_registered') fail(['facts', 'vatStatus'], 'vat_status_unsupported')
  } else if (requiresVatReg) {
    const allowsIdentified = country === 'CZ' && treatment === 'reverse_charge' && isIntraEu
    if (facts.vatStatus !== 'registered' && !(allowsIdentified && facts.vatStatus === 'identified_person')) {
      fail(['facts', 'vatStatus'], 'vat_status_unsupported')
    }
  } else if (facts.vatStatus === 'unknown') {
    fail(['facts', 'vatStatus'], 'vat_status_unsupported')
  }

  const euVatRegs = issuer.business.taxRegistrations.filter(item => item.scheme === spec.vat.vatScheme)
  const domesticTaxRegs = spec.vat.domesticTaxIdScheme
    ? issuer.business.taxRegistrations.filter(item => item.scheme === spec.vat.domesticTaxIdScheme)
    : []
  const deDomesticTaxOk = country === 'DE' && isDomestic && chargesVat && domesticTaxRegs.length === 1
  if (requiresVatReg && euVatRegs.length !== 1 && !deDomesticTaxOk) {
    fail(['issuer', 'business', 'taxRegistrations'], 'registration_invalid')
  }
  if (euVatRegs.length > 1 || (euVatRegs.length === 1 && !verifyCountryVatId(country, euVatRegs[0]!.value))) {
    fail(['issuer', 'business', 'taxRegistrations'], 'registration_invalid')
  }

  const currency = draft.currency?.value
  if (!currency) {
    fail(['draft', 'currency'], 'calculation_invalid')
    return refused(failures)
  }
  if (calculation.currencyCatalogueVersion !== financeCurrencyCatalogueFor(currency)) {
    fail(['calculation', 'currencyCatalogueVersion'], 'calculation_mismatch')
  }
  if (!['none', 'unconditional_before_tax'].includes(facts.discountTreatment)) {
    fail(['facts', 'discountTreatment'], 'scenario_unsupported')
  }

  const allowedRates = treatment === 'domestic_standard'
    ? [spec.vat.standardRatePercent]
    : treatment === 'reduced'
      ? [spec.vat.standardRatePercent, ...spec.vat.reducedRatePercents]
      : []
  let hasReducedLine = false
  for (const [index, line] of draft.lines.entries()) {
    if (!line.description.value.trim()) fail(['draft', 'lines', index, 'description'], 'line_particulars_incomplete')
    if (facts.discountTreatment === 'none' && decimalUnits(line.discountPercent.value, 6) !== 0n) {
      fail(['draft', 'lines', index, 'discountPercent'], 'scenario_unsupported')
    }
    const tax = line.tax.value
    if (chargesVat) {
      if (tax.mode !== 'exclusive' || tax.components.length !== 1 || tax.components[0]?.componentId !== 'vat') {
        fail(['draft', 'lines', index, 'tax'], 'tax_shape_mismatch')
      } else {
        const lineUnits = decimalUnits(tax.components[0].ratePercent, 6)
        const matched = allowedRates.some(rate => decimalUnits(rate, 6) === lineUnits)
        if (!matched) fail(['draft', 'lines', index, 'tax'], 'tax_shape_mismatch')
        if (spec.vat.reducedRatePercents.some(rate => decimalUnits(rate, 6) === lineUnits)) hasReducedLine = true
      }
    } else {
      const zeroExclusive = tax.mode === 'exclusive' && tax.components.length === 1
        && tax.components[0]?.componentId === 'vat' && decimalUnits(tax.components[0].ratePercent, 6) === 0n
      if (tax.mode !== 'none' && !(treatment === 'zero' && zeroExclusive)) {
        fail(['draft', 'lines', index, 'tax'], 'tax_shape_mismatch')
      }
    }
  }
  if (treatment === 'reduced' && !hasReducedLine) fail(['facts', 'taxTreatment'], 'tax_shape_mismatch')

  let localVat: { currency: 'GBP' | 'EUR' | 'CZK' | 'DKK' | 'HUF' | 'PLN' | 'RON' | 'SEK'; netAmount: string; taxAmount: string } | null = null
  const localCurrency = spec.currency as 'GBP' | 'EUR' | 'CZK' | 'DKK' | 'HUF' | 'PLN' | 'RON' | 'SEK'
  try {
    const expected = calculateFinanceInvoice({
      policyVersion: FINANCE_NATIVE_MONEY_POLICY_VERSION,
      currency,
      lines: draft.lines.map(line => ({
        lineId: line.lineId, quantity: line.quantity.value, unitPrice: line.unitPrice.value,
        discountPercent: line.discountPercent.value, tax: line.tax.value,
      })),
    })
    if (!isDeepStrictEqual(expected, calculation)) fail(['calculation'], 'calculation_mismatch')
    if (getFinanceCurrencyPrecision(currency) !== calculation.precision) fail(['calculation', 'precision'], 'calculation_mismatch')
    if (minorAmount(currency, expected.grossAmount) === 0n) fail(['calculation', 'grossAmount'], 'calculation_invalid')

    if (chargesVat && currency !== localCurrency) {
      if (!facts.localTaxFx) {
        fail(['facts', 'localTaxFx'], 'local_tax_fx_missing')
      } else if (facts.localTaxFx.sourceCurrency !== currency
        || facts.localTaxFx.targetCurrency !== localCurrency
        || facts.localTaxFx.method === 'other'
        || (draft.issueDate && facts.localTaxFx.effectiveDate > draft.issueDate.value)) {
        fail(['facts', 'localTaxFx'], 'vat_fx_policy_unsupported')
      } else {
        localVat = {
          currency: localCurrency,
          netAmount: convertExactLocalAmount(expected.netAmount, currency, localCurrency, facts.localTaxFx),
          taxAmount: convertExactLocalAmount(expected.taxAmount, currency, localCurrency, facts.localTaxFx),
        }
      }
    } else if (chargesVat) {
      if (facts.localTaxFx) fail(['facts', 'localTaxFx'], 'unexpected_tax_fx')
      localVat = { currency: localCurrency, netAmount: expected.netAmount, taxAmount: expected.taxAmount }
    } else if (facts.localTaxFx) {
      fail(['facts', 'localTaxFx'], 'unexpected_tax_fx')
    }
  } catch {
    fail(['calculation'], 'calculation_invalid')
  }

  if (failures.length) return refused(failures)
  if (!draft.issueDate || !draft.dueDate) throw new Error('Validated native dates missing')

  const retentionFloors = [addYears(facts.accountingPeriodEnd, spec.retention.accountingYears)]
  if (chargesVat && facts.vatPeriodEnd) retentionFloors.push(addYears(facts.vatPeriodEnd, spec.retention.vatYears))
  if (facts.retentionExtensionThrough) retentionFloors.push(facts.retentionExtensionThrough)

  const fxRateText = facts.localTaxFx
    ? `${facts.localTaxFx.sourceUnits} ${facts.localTaxFx.sourceCurrency} = ${facts.localTaxFx.targetUnits} ${facts.localTaxFx.targetCurrency} (${facts.localTaxFx.sourceReference}, ${facts.localTaxFx.effectiveDate})`
    : undefined
  const mandatoryStatements = buildMandatoryStatutoryStatements({
    countryCode: country,
    taxTreatment: treatment,
    vatStatus: facts.vatStatus,
    legalForm: facts.legalForm,
    disclosures: facts.statutoryDisclosures ?? (facts.czechRegisterEntry ? { registerEntry: facts.czechRegisterEntry } : null),
    localVatSummary: localVat && currency !== localCurrency ? { ...localVat, fxRateText } : null,
  })

  return FinanceNativeIssueRuleResultSchema.parse({
    status: 'accepted',
    evidence: {
      inputHash: commitment(value),
      inputHashVersion: 'native-rules-input-v1',
      rulesVersion: FINANCE_NATIVE_RULES_V2_VERSION,
      country,
      effectiveFrom: FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM,
      effectiveThrough: FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH,
      ruleset,
      issuerReference: issuer.reference,
      context: value.context,
      supplyDate: facts.supplyDate,
      issueDate: draft.issueDate.value,
      taxPointDate: facts.taxPointDate,
      dueDate: draft.dueDate.value,
      taxTreatment: treatment,
      standardRatePercent: chargesVat ? spec.vat.standardRatePercent : null,
      calculation,
      localVat,
      minimumRetainThrough: retentionFloors.sort().at(-1),
      legalHold: facts.legalHold,
      sourceIds: spec.statutorySources.map(source => source.id),
      sourceAccessDate: FINANCE_NATIVE_RULE_V2_SOURCE_DATE,
      roundingInterpretation: 'bounded_product_policy_not_universal_statutory_method',
      mandatoryStatements,
      eInvoicingStatus: spec.eInvoicing2026.domesticB2bStatus,
      effectAdmission: 'requires_current_service_admission',
      issueReadiness: 'unavailable',
      blockers: ['actual_correction_service_required', 'ledger_authority_retention_admission_required'],
      legalIssueEventRequired: 'customer_availability_or_transmission',
    },
  })
}
