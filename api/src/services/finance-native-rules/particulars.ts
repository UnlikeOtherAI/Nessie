import type { FinanceNativeIssueRuleInput } from '@nessie/schemas/finance-native-rules'
import { FINANCE_NATIVE_NUMBERING_POLICY, FINANCE_NATIVE_RULES_VERSION } from '@nessie/schemas/finance-native-rules'
import type { Fail } from './common.js'
import { day, inRulesWindow, same } from './common.js'

export function validateParticulars(input: FinanceNativeIssueRuleInput, country: 'GB' | 'CZ', fail: Fail): void {
  const { context, issuer, draft, facts, numbering } = input
  const ref = issuer.reference
  if (ref.organizationId !== context.organizationId || ref.teamId !== context.teamId
    || draft.billTo.reference.organizationId !== context.organizationId
    || draft.billTo.reference.teamId !== context.teamId) fail(['context'], 'scope_mismatch')
  // Provenance is document evidence, not permission. Its team must still be the selected team.
  const inspectSources = (value: unknown, path: (string | number)[]): void => {
    if (!value || typeof value !== 'object') return
    if (Array.isArray(value)) { value.forEach((item, index) => inspectSources(item, [...path, index])); return }
    const object = value as Record<string, unknown>
    if (object.kind === 'crm') {
      const source = object.reference as { organizationId: string; teamId: string }
      if (source.organizationId !== context.organizationId || source.teamId !== context.teamId)
        fail(path, 'scope_mismatch')
    }
    for (const [key, child] of Object.entries(object)) inspectSources(child, [...path, key])
  }
  inspectSources(draft, ['draft'])
  const business = issuer.business
  const address = business.postalAddress
  if (!business.legalName?.trim()) fail(['issuer', 'business', 'legalName'], 'issuer_incomplete')
  if (!address) fail(['issuer', 'business', 'postalAddress'], 'issuer_incomplete')
  else {
    if (!address.lines?.length || !address.lines.every(line => line.trim()))
      fail(['issuer', 'business', 'postalAddress', 'lines'], 'issuer_incomplete')
    for (const field of ['locality', 'postalCode'] as const)
      if (!address[field]) fail(['issuer', 'business', 'postalAddress', field], 'issuer_incomplete')
    if (address.countryCode !== country) fail(['issuer', 'business', 'postalAddress', 'countryCode'], 'issuer_incomplete')
  }
  const requiredForm = country === 'GB' ? 'uk_private_limited' : 'cz_sro'
  if (facts.legalForm !== requiredForm) fail(['facts', 'legalForm'], 'legal_form_unsupported')
  if (country === 'CZ') {
    const ico = business.registrations.filter(item => item.scheme === 'CZ_ICO')
    if (ico.length !== 1 || !/^[0-9]{8}$/.test(ico[0]?.value ?? ''))
      fail(['issuer', 'business', 'registrations'], 'registration_invalid')
    if (!facts.czechRegisterEntry) fail(['facts', 'czechRegisterEntry'], 'registration_invalid')
    if (!facts.accountingResponsibilityReference)
      fail(['facts', 'accountingResponsibilityReference'], 'responsibility_reference_required')
  }
  const recipient = draft.billTo.commercial
  if (draft.billTo.role !== 'business') fail(['draft', 'billTo', 'role'], 'recipient_incomplete')
  if (!recipient.legalName?.value.trim()) fail(['draft', 'billTo', 'commercial', 'legalName'], 'recipient_incomplete')
  const recipientAddress = recipient.address
  const recipientPath = ['draft', 'billTo', 'commercial', 'address']
  if (!recipientAddress) fail(recipientPath, 'recipient_incomplete')
  else {
    if (!recipientAddress.lines.every(line => line.value.trim())) fail([...recipientPath, 'lines'], 'recipient_incomplete')
    for (const field of ['locality', 'postalCode'] as const)
      if (!recipientAddress[field]?.value.trim()) fail([...recipientPath, field], 'recipient_incomplete')
    if (recipientAddress.countryCode.value !== country) fail([...recipientPath, 'countryCode'], 'recipient_incomplete')
  }
  if (facts.recipientTaxIdentifier.status === 'unknown')
    fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
  if (facts.recipientTaxIdentifier.status === 'allocated'
    && recipient.taxIdentifier?.value !== facts.recipientTaxIdentifier.value)
    fail(['draft', 'billTo', 'commercial', 'taxIdentifier'], 'recipient_tax_identifier_missing')
  if (facts.recipientTaxIdentifier.status === 'not_allocated' && recipient.taxIdentifier)
    fail(['facts', 'recipientTaxIdentifier'], 'recipient_tax_identifier_missing')
  // An entered issuer override must not silently replace the selected configuration at issue.
  const intent = draft.issuerIntent
  if ((intent.legalName && intent.legalName.value !== business.legalName)
    || (intent.taxIdentifier && !business.taxRegistrations.some(item => item.value === intent.taxIdentifier?.value))
    || (intent.registration && !business.registrations.some(item => item.value === intent.registration?.value)))
    fail(['draft', 'issuerIntent'], 'issuer_intent_mismatch')
  if (intent.address) {
    const expected = { lines: address?.lines, locality: address?.locality, region: address?.region,
      postalCode: address?.postalCode, countryCode: address?.countryCode }
    const entered = { lines: intent.address.lines.map(line => line.value), locality: intent.address.locality?.value,
      region: intent.address.region?.value, postalCode: intent.address.postalCode?.value,
      countryCode: intent.address.countryCode.value }
    if (!same(expected, entered)) fail(['draft', 'issuerIntent', 'address'], 'issuer_intent_mismatch')
  }
  if (numbering.issuerId !== ref.issuerId || !same(numbering.policy, FINANCE_NATIVE_NUMBERING_POLICY))
    fail(['numbering'], 'numbering_policy_mismatch')
  for (const field of ['issuerEstablishedCountryCode', 'debtorEstablishedCountryCode', 'placeOfSupplyCountryCode'] as const)
    if (facts[field] !== country) fail(['facts', field], 'domestic_facts_required')
  if (facts.territory !== (country === 'GB' ? 'great_britain' : 'czech_republic'))
    fail(['facts', 'territory'], 'scenario_unsupported')
  if (facts.recipientKind !== 'business') fail(['facts', 'recipientKind'], 'scenario_unsupported')
  if (!['goods', 'services'].includes(facts.supplyKind)) fail(['facts', 'supplyKind'], 'scenario_unsupported')
  if (facts.supplyStatus !== 'completed') fail(['facts', 'supplyStatus'], 'scenario_unsupported')
  if (facts.regime !== 'ordinary') fail(['facts', 'regime'], 'scenario_unsupported')
  if (facts.earlierPaymentOrInvoice) fail(['facts', 'earlierPaymentOrInvoice'], 'scenario_unsupported')
  const issueDate = draft.issueDate?.value
  if (!issueDate) { fail(['draft', 'issueDate'], 'issue_date_invalid'); return }
  if (!inRulesWindow(FINANCE_NATIVE_RULES_VERSION, issueDate)) fail(['draft', 'issueDate'], 'date_outside_rules_version')
  if (!inRulesWindow(FINANCE_NATIVE_RULES_VERSION, facts.supplyDate))
    fail(['facts', 'supplyDate'], 'date_outside_rules_version')
  const lag = day(issueDate) - day(facts.supplyDate)
  if (lag < 0) fail(['draft', 'issueDate'], 'issue_date_invalid')
  const vat = facts.taxTreatment === 'domestic_standard'
  const basis = facts.ukTaxPointBasis
  if (country === 'GB' && vat) {
    if (!basis || basis.method !== 'invoice_within_14_days' || basis.validFrom > facts.supplyDate
      || (basis.validThrough !== null && basis.validThrough < issueDate))
      fail(['facts', 'ukTaxPointBasis'], 'tax_point_basis_unsupported')
  } else if (basis !== null) fail(['facts', 'ukTaxPointBasis'], 'tax_point_basis_unsupported')
  const expectedPoint = vat ? (country === 'GB' && lag <= 14 ? issueDate : facts.supplyDate) : null
  if (facts.taxPointDate !== expectedPoint) fail(['facts', 'taxPointDate'], 'tax_point_mismatch')
  // Conservative calendar-day cap. No weekend/holiday extension is asserted by this version.
  if (vat && lag > (country === 'GB' ? 30 : 15)) fail(['draft', 'issueDate'], 'issue_deadline_unsupported')
  if (facts.vatStatusValidFrom > (expectedPoint ?? facts.supplyDate) || facts.vatStatusValidFrom > issueDate
    || facts.vatStatusValidFrom > facts.supplyDate) fail(['facts', 'vatStatusValidFrom'], 'vat_status_dates_invalid')
  if (facts.vatStatusValidThrough !== null && (facts.vatStatusValidThrough < issueDate
    || facts.vatStatusValidThrough < facts.supplyDate)) fail(['facts', 'vatStatusValidThrough'], 'vat_status_dates_invalid')
  if (facts.dueDateBasis !== 'agreed_date') fail(['facts', 'dueDateBasis'], 'due_terms_required')
  if (!draft.dueDate) fail(['draft', 'dueDate'], 'due_terms_required')
  else if (day(draft.dueDate.value) < day(issueDate) || day(draft.dueDate.value) - day(issueDate) > 60)
    fail(['draft', 'dueDate'], 'due_terms_unsupported')
  if (!draft.terms?.value.trim()) fail(['draft', 'terms'], 'due_terms_required')
  if (!facts.electronicRecipientAgreement) fail(['facts', 'electronicRecipientAgreement'], 'electronic_agreement_required')
  if (facts.plannedAvailabilityDate !== issueDate) fail(['facts', 'plannedAvailabilityDate'], 'availability_date_mismatch')
  if (facts.accountingPeriodEnd < issueDate || day(facts.accountingPeriodEnd) - day(issueDate) > 366)
    fail(['facts', 'accountingPeriodEnd'], 'retention_period_invalid')
  if (vat && (!facts.vatPeriodEnd || facts.vatPeriodEnd < (expectedPoint ?? issueDate)
    || day(facts.vatPeriodEnd) - day(expectedPoint ?? issueDate) > 92))
    fail(['facts', 'vatPeriodEnd'], 'retention_period_invalid')
}
