import {
  FINANCE_NATIVE_NUMBERING_POLICY,
  type FinanceNativeIssueRuleInput,
} from '@nessie/schemas/finance-native-rules'
import {
  FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM,
  FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH,
  getFinanceInvoicingJurisdiction,
  isEuMemberCountry,
  type FinanceInvoicingJurisdictionSpec,
} from '@nessie/schemas/finance-invoicing-jurisdictions'
import { day, same, type Fail } from './common.js'
import {
  computeDomesticIssueDeadline,
  followMonthDay,
  isNorthernIrelandDeliveryAddress,
  normalizeTaxIdentifier,
  verifyCompanyRegistrationId,
} from './eu-uk-helpers.js'

const inV2Window = (value: string): boolean =>
  value >= FINANCE_NATIVE_RULES_V2_EFFECTIVE_FROM && value <= FINANCE_NATIVE_RULES_V2_EFFECTIVE_THROUGH

/** Validate scope, issuer/recipient statutory particulars, dates, deadlines, and retention anchors for v2 EU27+UK rules. */
export function validateV2Particulars(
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
  const issuerPostalOptional = Boolean(spec.companyRegister.postalCodeOptional)
  if (!business.legalName?.trim()) fail(['issuer', 'business', 'legalName'], 'issuer_incomplete')
  if (!address || !address.lines?.length || !address.lines.every(line => line.trim())
    || !address.locality || (!issuerPostalOptional && !address.postalCode) || address.countryCode !== country) {
    fail(['issuer', 'business', 'postalAddress'], 'issuer_incomplete')
  }
  if (!spec.legalForms.includes(facts.legalForm)) fail(['facts', 'legalForm'], 'legal_form_unsupported')
  if (!spec.allowedTerritories.includes(facts.territory)) fail(['facts', 'territory'], 'scenario_unsupported')

  const isCorporate = spec.corporateLegalForms.includes(facts.legalForm)
  const disclosures = facts.statutoryDisclosures ?? null
  const registerEntry = disclosures?.registerEntry ?? facts.czechRegisterEntry

  // Czech DB trigger & Civil Code §435 require czechRegisterEntry for all Czech business forms (including OSVČ).
  if (country === 'CZ' && !facts.czechRegisterEntry?.trim()) {
    fail(['facts', 'czechRegisterEntry'], 'registration_invalid')
  }

  if (isCorporate && spec.companyRegister.registrationRequiredForCorporate) {
    const scheme = spec.companyRegister.registrationScheme
    const matches = business.registrations.filter(item => item.scheme === scheme)
    if (matches.length !== 1 || !verifyCompanyRegistrationId(spec, matches[0]!.value)) {
      fail(['issuer', 'business', 'registrations'], 'registration_invalid')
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
  } else if (!isCorporate && spec.companyRegister.soleTraderRegisterRequired) {
    const scheme = spec.companyRegister.registrationScheme
    const matches = business.registrations.filter(item => item.scheme === scheme)
    if (country === 'CZ') {
      if (!registerEntry?.trim()) fail(['facts', 'czechRegisterEntry'], 'registration_invalid')
      if (matches.length !== 1 || !verifyCompanyRegistrationId(spec, matches[0]!.value)) {
        fail(['issuer', 'business', 'registrations'], 'registration_invalid')
      }
    } else if (matches.length === 1 && !verifyCompanyRegistrationId(spec, matches[0]!.value)) {
      fail(['issuer', 'business', 'registrations'], 'registration_invalid')
    } else if (matches.length === 0 && facts.vatStatus === 'registered') {
      fail(['issuer', 'business', 'registrations'], 'registration_invalid')
    }
  }

  const recipient = draft.billTo.commercial
  if (draft.billTo.role !== 'business' || !recipient.legalName?.value.trim()) {
    fail(['draft', 'billTo', 'commercial', 'legalName'], 'recipient_incomplete')
  }
  const recipientAddress = recipient.address
  const recipientCountrySpec = recipientAddress ? getFinanceInvoicingJurisdiction(recipientAddress.countryCode.value) : null
  const recipientPostalOptional = Boolean(recipientCountrySpec?.companyRegister.postalCodeOptional)
  if (!recipientAddress || !recipientAddress.lines.every(line => line.value.trim())
    || !recipientAddress.locality?.value.trim()
    || (!recipientPostalOptional && !recipientAddress.postalCode?.value.trim())) {
    fail(['draft', 'billTo', 'commercial', 'address'], 'recipient_incomplete')
  } else if (recipientAddress.countryCode.value !== facts.debtorEstablishedCountryCode) {
    fail(['draft', 'billTo', 'commercial', 'address', 'countryCode'], 'recipient_incomplete')
  }

  if (facts.recipientTaxIdentifier.status === 'unknown') {
    fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
  }
  if (facts.recipientTaxIdentifier.status === 'allocated') {
    const expectedNorm = normalizeTaxIdentifier(facts.recipientTaxIdentifier.value)
    const draftNorm = recipient.taxIdentifier ? normalizeTaxIdentifier(recipient.taxIdentifier.value) : null
    if (draftNorm !== expectedNorm) {
      fail(['draft', 'billTo', 'commercial', 'taxIdentifier'], 'recipient_tax_identifier_missing')
    }
  }
  if (facts.recipientTaxIdentifier.status === 'not_allocated' && recipient.taxIdentifier) {
    fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
  }

  const intent = draft.issuerIntent
  if ((intent.legalName && intent.legalName.value !== business.legalName)
    || (intent.taxIdentifier && !business.taxRegistrations.some(item =>
      normalizeTaxIdentifier(item.value) === normalizeTaxIdentifier(intent.taxIdentifier!.value)))
    || (intent.registration && !business.registrations.some(item =>
      item.value.trim().toUpperCase() === intent.registration!.value.trim().toUpperCase()))) {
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

  const isDomestic = facts.debtorEstablishedCountryCode === country && facts.placeOfSupplyCountryCode === country
  const isEuToNiGoods = spec.isEuMember && facts.supplyKind === 'goods'
    && facts.debtorEstablishedCountryCode === 'GB'
    && facts.recipientTaxIdentifier.status === 'allocated'
    && normalizeTaxIdentifier(facts.recipientTaxIdentifier.value).startsWith('XI')
    && isNorthernIrelandDeliveryAddress(draft.serviceLocation)
  const isIntraEu = (
    (spec.isEuMember || (country === 'GB' && facts.territory === 'northern_ireland' && facts.supplyKind === 'goods'))
    && isEuMemberCountry(facts.debtorEstablishedCountryCode)
    && facts.debtorEstablishedCountryCode !== country
  ) || isEuToNiGoods
  if (isIntraEu && spec.issueDeadline.intraEuFollowMonthDay) {
    if (issueDate > followMonthDay(facts.supplyDate, spec.issueDeadline.intraEuFollowMonthDay)) {
      fail(['draft', 'issueDate'], 'issue_deadline_unsupported')
    }
  } else if (isDomestic && (chargesVat || facts.vatStatus === 'registered'
    || facts.vatStatus === 'identified_person' || spec.issueDeadline.domesticB2b.kind === 'immediate')) {
    const domesticDeadline = computeDomesticIssueDeadline(spec, facts.supplyDate, expectedPoint)
    if (issueDate > domesticDeadline) fail(['draft', 'issueDate'], 'issue_deadline_unsupported')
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

  // VAT retention period applies to ALL VAT-registered / identified-person invoices (including zero-rated & reverse charge).
  const needsVatPeriodEnd = (facts.vatStatus === 'registered' || facts.vatStatus === 'identified_person')
    && (spec.retention.vatAnchor ?? 'vat_period_end') === 'vat_period_end'
  if (needsVatPeriodEnd) {
    const anchorDate = expectedPoint ?? facts.supplyDate
    if (!facts.vatPeriodEnd || facts.vatPeriodEnd < anchorDate || day(facts.vatPeriodEnd) - day(anchorDate) > 92) {
      fail(['facts', 'vatPeriodEnd'], 'retention_period_invalid')
    }
  }
}
