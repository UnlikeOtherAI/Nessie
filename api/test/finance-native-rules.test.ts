import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FINANCE_NATIVE_ISSUER_RULESETS, FINANCE_NATIVE_NUMBERING_POLICY,
  FinanceNativeIssueRuleResultSchema, FinanceNativeCorrectionRuleResultSchema,
  type FinanceNativeIssueRuleInput, type FinanceNativeIssueRuleResult,
  type FinanceNativeCorrectionRuleInput, type FinanceNativeCorrectionRuleResult,
} from '@nessie/schemas/finance-native-rules'
import { FINANCE_MONEY_POLICY_VERSION, type FinanceCurrency } from '@nessie/schemas/finance-money'
import { calculateFinanceInvoice } from '../src/services/finance-money/invoice.js'
import { evaluateFinanceNativeIssueRules, evaluateFinanceNativeCorrectionRules } from '../src/services/finance-native-rules/index.js'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const entered = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })
const date = (days: number) => new Date(Date.UTC(2026, 10, 1 + days)).toISOString().slice(0, 10)
function fixture(country: 'GB' | 'CZ' = 'GB', vat = true, currency: FinanceCurrency = country === 'GB' ? 'GBP' : 'CZK'):
FinanceNativeIssueRuleInput {
  const rule = FINANCE_NATIVE_ISSUER_RULESETS.find(item => item.issuingCountryCode === country)
  assert.ok(rule)
  const reference = { organizationId: id(1), teamId: id(2), provider: 'deepcrm' as const,
    authorityBindingId: id(3), nativeObjectId: 'business', nativeRecordId: 'synthetic-debtor' }
  const draft: FinanceNativeIssueRuleInput['draft'] = {
    schemaVersion: 1, billTo: { role: 'business', reference, commercial: {
      legalName: entered('Fictional Debtor Ltd'), address: { lines: [entered('2 Fixture Street')],
        locality: entered('Fixture Town'), postalCode: entered('12345'), countryCode: entered(country) } } },
    serviceLocation: null, deliveryContact: null, payer: null, issuerIntent: {}, currency: entered(currency),
    issueDate: entered(date(0)), dueDate: entered(date(29)), terms: entered('Agreed payment by 30 November 2026'),
    lines: [{ lineId: 'a', description: entered('Completed consulting'), quantity: entered('1'),
      unitPrice: entered('100'), discountPercent: entered('0'), tax: entered(vat ? { mode: 'exclusive' as const,
        components: [{ componentId: 'vat', ratePercent: country === 'GB' ? '20' : '21' }] } : { mode: 'none' as const }) }],
    evidence: [],
  }
  return { contractVersion: 1, context: { organizationId: id(1), teamId: id(2), operationId: id(4),
    actor: { type: 'user', id: id(5) } },
    issuer: { schemaVersion: 1,
      reference: { organizationId: id(1), teamId: id(2), issuerId: id(6), configurationVersion: 1 },
      business: { legalName: country === 'GB' ? 'Fictional Issuer Ltd' : 'Fictional Issuer s.r.o.', postalAddress: { lines: ['1 Fixture Street'],
        locality: 'Fixture Town', postalCode: '12345', countryCode: country },
      registrations: country === 'CZ' ? [{ scheme: 'CZ_ICO', value: '12345678' }] : [],
      taxRegistrations: vat ? [{ scheme: country === 'GB' ? 'GB_VAT' : 'CZ_DIC',
        value: country === 'GB' ? 'GB123456789' : 'CZ12345678' }] : [] },
      issuingCountryCode: country, defaultCurrencyCode: country === 'GB' ? 'GBP' : 'CZK',
      ruleset: rule.reference, retentionPolicy: rule.retentionPolicy },
    draft, calculation: calculateFinanceInvoice({ policyVersion: FINANCE_MONEY_POLICY_VERSION, currency,
      lines: draft.lines.map(line => ({ lineId: line.lineId, quantity: line.quantity.value,
        unitPrice: line.unitPrice.value,
        discountPercent: line.discountPercent.value, tax: line.tax.value })) }),
    facts: { legalForm: country === 'GB' ? 'uk_private_limited' : 'cz_sro', issuerEstablishedCountryCode: country,
      debtorEstablishedCountryCode: country, placeOfSupplyCountryCode: country,
      territory: country === 'GB' ? 'great_britain' : 'czech_republic',
      recipientKind: 'business', supplyKind: 'services',
      supplyStatus: 'completed', regime: 'ordinary', discountTreatment: 'none', earlierPaymentOrInvoice: false, supplyDate: date(0),
      taxPointDate: vat ? date(0) : null,
      ukTaxPointBasis: country === 'GB' && vat ? { method: 'invoice_within_14_days',
        validFrom: '2026-01-01', validThrough: null, evidenceReference: id(9) } : null, taxTreatment: vat ? 'domestic_standard' : 'non_registered_domestic',
      vatStatus: vat ? 'registered' : 'non_registered', vatStatusValidFrom: '2026-01-01', vatStatusValidThrough: null,
      issuerContact: 'billing@example.invalid', czechRegisterEntry: country === 'CZ' ? 'Fixture court, section C, file 1' : null,
      recipientTaxIdentifier: { status: 'not_allocated' }, dueDateBasis: 'agreed_date',
      electronicRecipientAgreement: true, plannedAvailabilityDate: date(0), accountingPeriodEnd: '2026-12-31',
      vatPeriodEnd: vat ? '2026-11-30' : null, retentionExtensionThrough: null, legalHold: false,
      accountingResponsibilityReference: country === 'CZ' ? id(8) : null, localTaxFx: null },
    numbering: { seriesId: id(7), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY } }
}
function recalculate(value: FinanceNativeIssueRuleInput): void {
  value.calculation = calculateFinanceInvoice({ policyVersion: FINANCE_MONEY_POLICY_VERSION,
    currency: value.draft.currency?.value ?? 'GBP', lines: value.draft.lines.map(line => ({ lineId: line.lineId,
      quantity: line.quantity.value, unitPrice: line.unitPrice.value, discountPercent: line.discountPercent.value,
      tax: line.tax.value })) })
}
function expectAccepted(result: FinanceNativeIssueRuleResult): asserts result is Extract<FinanceNativeIssueRuleResult,
{ status: 'accepted' }> { assert.equal(result.status, 'accepted', JSON.stringify(result)) }
function expectCredit(result: FinanceNativeCorrectionRuleResult):
asserts result is Extract<FinanceNativeCorrectionRuleResult,
{ status: 'accepted' }> { assert.equal(result.status, 'accepted', JSON.stringify(result)) }
function expectRefused(result: FinanceNativeIssueRuleResult | FinanceNativeCorrectionRuleResult, code: string): void {
  assert.equal(result.status, 'refused', JSON.stringify(result))
  if (result.status !== 'refused') return
  assert.ok(result.failures.some(failure => failure.code === code), JSON.stringify(result))
  assert.equal(result.draftPreserved, true)
  assert.equal(result.issueReadiness, 'unavailable')
}
function correction(original = fixture()): FinanceNativeCorrectionRuleInput {
  return { contractVersion: 1,
    context: { ...original.context, operationId: id(20), actor: { type: 'agent', id: id(21) } },
    original, originalDocument: { id: id(10), revision: 1, number: 'INV-2026-1', issueDate: date(0) },
    correctionCase: 'agreed_price_reduction', reason: 'Agreed reduction in completed services',
    eventDate: date(1), issueDate: date(2), vatStatusUnchanged: true, refundOrOffsetDate: null,
    accountingPeriodEnd: '2026-12-31',
    vatPeriodEnd: original.facts.taxTreatment === 'domestic_standard' && original.issuer.issuingCountryCode === 'CZ'
      ? '2026-11-30' : null, retentionExtensionThrough: null, legalHold: false,
    priorCredits: original.calculation.lines.map(line => ({ lineId: line.lineId, netAmount: '0',
      taxComponents: line.taxComponents.map(component => ({ componentId: component.componentId, amount: '0' })) })),
    lines: [{ lineId: 'a', netAmount: original.calculation.lines[0]?.netAmount ?? '0',
      quantity: original.draft.lines[0]?.quantity.value ?? '1' }], numbering: original.numbering }
}

test('GB/CZ full particulars accept exact native policy evidence without enabling issuance', () => {
  for (const country of ['GB', 'CZ'] as const) for (const vat of [true, false]) {
    const value = fixture(country, vat)
    const original = structuredClone(value)
    const result = evaluateFinanceNativeIssueRules(value)
    expectAccepted(result)
    assert.deepEqual(value, original)
    assert.equal(FinanceNativeIssueRuleResultSchema.safeParse(result).success, true)
    assert.equal(result.evidence.issueReadiness, 'unavailable')
    assert.deepEqual(result.evidence.blockers, ['actual_correction_service_required', 'ledger_authority_retention_admission_required'])
    assert.equal(result.evidence.rulesVersion, '2026-11-08.v1')
    assert.equal(result.evidence.calculation.grossAmount, vat ? (country === 'GB' ? '120.00' : '121.00') : '100.00')
    assert.equal(result.evidence.minimumRetainThrough, country === 'GB' ? '2032-12-31' : vat ? '2036-11-30' : '2031-12-31')
  }
})

test('all six non-VAT currencies are independent of issuer country and editable default', () => {
  for (const country of ['GB', 'CZ'] as const) for (const currency of ['GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'] as const) {
    const value = fixture(country, false, currency)
    value.issuer.defaultCurrencyCode = currency === 'GBP' ? 'CZK' : 'GBP'
    value.draft.lines[0]!.unitPrice = entered(currency === 'KWD' ? '1.001' : currency === 'JPY' ? '123' : '1.01')
    recalculate(value)
    const result = evaluateFinanceNativeIssueRules(value)
    expectAccepted(result)
    assert.equal(result.evidence.localVat, null)
    assert.equal(result.evidence.calculation.netAmount, value.draft.lines[0]!.unitPrice.value)
  }
})

test('bookkeeping currencies retain exact amounts without admitting new native invoice cases', () => {
  for (const currency of ['PLN', 'DKK', 'HUF', 'RON', 'SEK', 'BGN'] as const) {
    const value = fixture('GB', false, currency)
    assert.equal(value.calculation.currencyCatalogueVersion, 'finance-currencies-v2')
    assert.equal(value.calculation.grossAmount, '100.00')
    const result = evaluateFinanceNativeIssueRules(value)
    assert.ok(result.status === 'refused' && result.failures.some(f => f.code === 'scenario_unsupported'))
  }
})

test('foreign VAT requires separately implemented local tax FX, never inferred from currency/default/address', () => {
  for (const country of ['GB', 'CZ'] as const) for (const currency of ['GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'] as const) {
    if (currency === (country === 'GB' ? 'GBP' : 'CZK')) continue
    const value = fixture(country, true, currency)
    expectRefused(evaluateFinanceNativeIssueRules(value), 'local_tax_fx_missing')
    value.facts.localTaxFx = { method: country === 'GB' ? 'hmrc_period' : 'cnb_daily', sourceCurrency: currency,
      targetCurrency: country === 'GB' ? 'GBP' : 'CZK', sourceUnits: '100', targetUnits: '12.3456789',
      effectiveDate: date(0), sourceReference: 'Fixture source rate' }
    expectRefused(evaluateFinanceNativeIssueRules(value), 'vat_fx_policy_unsupported')
  }
  const value = fixture('GB', false)
  value.facts.localTaxFx = { method: 'market_selling', sourceCurrency: 'USD', targetCurrency: 'GBP',
    sourceUnits: '1', targetUnits: '0.8', effectiveDate: date(0), sourceReference: 'Fixture' }
  expectRefused(evaluateFinanceNativeIssueRules(value), 'unexpected_tax_fx')
})

test('explicit commercial/tax facts refuse every excluded tax treatment, supply and regime', () => {
  for (const taxTreatment of ['reduced', 'zero', 'exempt', 'reverse_charge', 'out_of_scope', 'unknown'] as const) {
    const value = fixture(); value.facts.taxTreatment = taxTreatment
    expectRefused(evaluateFinanceNativeIssueRules(value), 'tax_treatment_unsupported')
  }
  for (const supplyStatus of ['advance', 'continuous', 'instalment', 'other'] as const) {
    const value = fixture(); value.facts.supplyStatus = supplyStatus
    expectRefused(evaluateFinanceNativeIssueRules(value), 'scenario_unsupported')
  }
  for (const regime of ['cash_accounting', 'flat_rate', 'margin', 'vat_group', 'self_billing', 'other'] as const) {
    const value = fixture(); value.facts.regime = regime
    expectRefused(evaluateFinanceNativeIssueRules(value), 'scenario_unsupported')
  }
  for (const recipientKind of ['consumer', 'public_authority'] as const) {
    const value = fixture(); value.facts.recipientKind = recipientKind
    expectRefused(evaluateFinanceNativeIssueRules(value), 'scenario_unsupported')
  }
  for (const field of ['issuerEstablishedCountryCode', 'debtorEstablishedCountryCode', 'placeOfSupplyCountryCode'] as const) {
    const value = fixture(); value.facts[field] = 'CZ'
    expectRefused(evaluateFinanceNativeIssueRules(value), 'domestic_facts_required')
  }
  const value = fixture(); value.facts.earlierPaymentOrInvoice = true
  expectRefused(evaluateFinanceNativeIssueRules(value), 'scenario_unsupported')
  value.facts.earlierPaymentOrInvoice = false; value.facts.territory = 'northern_ireland'
  expectRefused(evaluateFinanceNativeIssueRules(value), 'scenario_unsupported')
})

test('missing legal particulars, unknown VAT status and source scope refuse at their fields', () => {
  const cases: [((value: FinanceNativeIssueRuleInput) => void), string][] = [
    [v => { v.context.teamId = id(99) }, 'scope_mismatch'],
    [v => { v.issuer.business.postalAddress!.locality = undefined }, 'issuer_incomplete'],
    [v => { v.draft.billTo.commercial.legalName = undefined }, 'recipient_incomplete'],
    [v => { v.facts.legalForm = 'other' }, 'legal_form_unsupported'],
    [v => { v.issuer.ruleset = { id: 'wrong', version: '1' } }, 'ruleset_mismatch'],
    [v => { v.issuer.retentionPolicy = null }, 'retention_policy_mismatch'],
    [v => { v.facts.vatStatus = 'identified_person' }, 'vat_status_unsupported'],
    [v => { v.facts.vatStatus = 'unknown' }, 'vat_status_unsupported'],
    [v => { v.issuer.business.taxRegistrations = [] }, 'registration_invalid'],
    [v => { v.facts.vatStatusValidFrom = date(1) }, 'vat_status_dates_invalid'],
    [v => { v.facts.vatStatusValidThrough = '2026-10-31' }, 'vat_status_dates_invalid'],
    [v => { v.facts.recipientTaxIdentifier = { status: 'unknown' } }, 'recipient_tax_identifier_missing'],
    [v => { v.facts.recipientTaxIdentifier = { status: 'allocated', value: 'GB999999999' } }, 'recipient_tax_identifier_missing'],
    [v => { v.numbering.issuerId = id(99) }, 'numbering_policy_mismatch'],
    [v => { v.draft.issuerIntent.legalName = entered('Different issuer') }, 'issuer_intent_mismatch'],
  ]
  for (const [change, code] of cases) {
    const value = fixture(); change(value)
    expectRefused(evaluateFinanceNativeIssueRules(value), code)
  }
  const cz = fixture('CZ'); cz.facts.czechRegisterEntry = null
  expectRefused(evaluateFinanceNativeIssueRules(cz), 'registration_invalid')
  cz.facts.czechRegisterEntry = 'Fixture court'; cz.facts.accountingResponsibilityReference = null
  expectRefused(evaluateFinanceNativeIssueRules(cz), 'responsibility_reference_required')
  const sourced = fixture()
  sourced.draft.lines[0]!.description.source = { kind: 'crm', reference: { ...sourced.draft.billTo.reference, teamId: id(99) },
    fieldKey: 'name', authorityVersion: '1', schemaVersion: '1', recordVersion: '1', observedAt: '2026-11-01T00:00:00.000Z' }
  expectRefused(evaluateFinanceNativeIssueRules(sourced), 'scope_mismatch')
})

test('UK 14-day tax-point and 30-day issue caps differ; Czech cap is 15 days', () => {
  for (const country of ['GB', 'CZ'] as const) for (const lag of [0, 14, 15, 16, 30, 31]) {
    const value = fixture(country)
    value.draft.issueDate = entered(date(lag)); value.facts.plannedAvailabilityDate = date(lag)
    value.facts.taxPointDate = country === 'GB' && lag <= 14 ? date(lag) : date(0)
    value.draft.dueDate = entered(date(lag + 5))
    const result = evaluateFinanceNativeIssueRules(value)
    if (lag <= (country === 'GB' ? 30 : 15)) expectAccepted(result)
    else expectRefused(result, 'issue_deadline_unsupported')
  }
  const value = fixture(); value.facts.taxPointDate = '2026-10-31'
  expectRefused(evaluateFinanceNativeIssueRules(value), 'tax_point_mismatch')
  value.facts.taxPointDate = date(0); value.draft.issueDate = entered('2026-10-31')
  expectRefused(evaluateFinanceNativeIssueRules(value), 'issue_date_invalid')
})

test('unknown statutory due trigger, unagreed/long terms and unavailable electronic issue are preserved refusals', () => {
  const cases: [((value: FinanceNativeIssueRuleInput) => void), string][] = [
    [v => { v.facts.dueDateBasis = 'statutory_trigger_unknown' }, 'due_terms_required'],
    [v => { v.draft.dueDate = null }, 'due_terms_required'],
    [v => { v.draft.terms = null }, 'due_terms_required'],
    [v => { v.draft.dueDate = entered(date(61)) }, 'due_terms_unsupported'],
    [v => { v.facts.electronicRecipientAgreement = false }, 'electronic_agreement_required'],
    [v => { v.facts.plannedAvailabilityDate = date(1) }, 'availability_date_mismatch'],
    [v => { v.facts.accountingPeriodEnd = '2026-10-31' }, 'retention_period_invalid'],
    [v => { v.facts.vatPeriodEnd = null }, 'retention_period_invalid'],
    [v => { v.facts.supplyDate = '2025-12-31' }, 'date_outside_rules_version'],
  ]
  for (const [change, code] of cases) {
    const value = fixture(); change(value)
    expectRefused(evaluateFinanceNativeIssueRules(value), code)
  }
  const held = fixture('CZ'); held.facts.legalHold = true; held.facts.retentionExtensionThrough = '2040-01-01'
  const result = evaluateFinanceNativeIssueRules(held); expectAccepted(result)
  assert.equal(result.evidence.minimumRetainThrough, '2040-01-01'); assert.equal(result.evidence.legalHold, true)
})

test('country calculation preserves UK line policy and refuses Czech staged/group discrepancies', () => {
  const uk = fixture(); uk.draft.lines = [0, 1, 2].map(index => ({ ...uk.draft.lines[0]!, lineId: String(index), unitPrice: entered('0.03') }))
  recalculate(uk); const accepted = evaluateFinanceNativeIssueRules(uk); expectAccepted(accepted)
  assert.equal(accepted.evidence.calculation.grossAmount, '0.12')
  const cz = fixture('CZ'); cz.draft.lines = uk.draft.lines.map(line => ({ ...line, tax: entered({ mode: 'exclusive',
    components: [{ componentId: 'vat', ratePercent: '21' }] }) })); recalculate(cz)
  expectRefused(evaluateFinanceNativeIssueRules(cz), 'tax_group_rounding_unsupported')
  cz.draft.lines = [{ ...cz.draft.lines[0]!, unitPrice: entered('0.005') }]; recalculate(cz)
  expectRefused(evaluateFinanceNativeIssueRules(cz), 'tax_base_rounding_unsupported')
  cz.draft.lines[0]!.unitPrice = entered('0.50'); recalculate(cz)
  const tie = evaluateFinanceNativeIssueRules(cz); expectAccepted(tie)
  assert.equal(tie.evidence.calculation.taxAmount, '0.11')
  cz.calculation.taxAmount = '0.10'
  expectRefused(evaluateFinanceNativeIssueRules(cz), 'calculation_mismatch')
})

test('inclusive, wrong-rate, zero-rate disguised as nonregistration and malformed calculations refuse', () => {
  const value = fixture(); value.draft.lines[0]!.tax = entered({ mode: 'inclusive', components: [{ componentId: 'vat', ratePercent: '20' }] })
  recalculate(value); expectRefused(evaluateFinanceNativeIssueRules(value), 'tax_shape_mismatch')
  value.draft.lines[0]!.tax = entered({ mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '5' }] })
  recalculate(value); expectRefused(evaluateFinanceNativeIssueRules(value), 'tax_shape_mismatch')
  const nonvat = fixture('GB', false); nonvat.draft.lines[0]!.tax = entered({ mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: '0' }] })
  recalculate(nonvat); expectRefused(evaluateFinanceNativeIssueRules(nonvat), 'tax_shape_mismatch')
  expectRefused(evaluateFinanceNativeIssueRules({ ...fixture(), ownerProfile: { country: 'GB' } }), 'invalid_input')
  expectRefused(evaluateFinanceNativeIssueRules({ ...fixture(), issueReadiness: 'ready' }), 'invalid_input')
  const invalid = fixture(); invalid.calculation.lines[0]!.netAmount = '100.001'
  expectRefused(evaluateFinanceNativeIssueRules(invalid), 'calculation_mismatch')
})

test('full and concordant partial corrections preserve originals, residuals and current actor receipts', () => {
  for (const country of ['GB', 'CZ'] as const) for (const vat of [true, false]) {
    const request = correction(fixture(country, vat)); request.lines[0]!.netAmount = '20'
    const original = structuredClone(request)
    const first = evaluateFinanceNativeCorrectionRules(request); expectCredit(first)
    assert.deepEqual(request, original)
    assert.equal(first.grossAmount, vat ? (country === 'GB' ? '24.00' : '24.20') : '20.00')
    assert.equal(first.context.operationId, id(20))
    assert.equal(first.evidence.issueReadiness, 'unavailable')
    assert.equal(first.recognition, vat ? country === 'GB' ? 'requires_refund_or_offset' : 'requires_recipient_availability_efforts' : 'commercial_only')
    request.priorCredits = first.cumulativeCredits; request.lines[0]!.netAmount = '80'
    const last = evaluateFinanceNativeCorrectionRules(request); expectCredit(last)
    assert.equal(last.grossAmount, vat ? country === 'GB' ? '96.00' : '96.80' : '80.00')
    assert.equal(FinanceNativeCorrectionRuleResultSchema.safeParse(last).success, true)
    request.priorCredits = last.cumulativeCredits
    expectRefused(evaluateFinanceNativeCorrectionRules(request), 'correction_capacity_exceeded')
  }
})

test('tiny VAT partials refuse unproved residual allocation; full exact original remains supported', () => {
  for (const country of ['GB', 'CZ'] as const) {
    const original = fixture(country); original.draft.lines[0]!.unitPrice = entered('0.03'); recalculate(original)
    const request = correction(original); request.lines[0]!.netAmount = '0.01'
    expectRefused(evaluateFinanceNativeCorrectionRules(request), 'correction_rounding_unsupported')
    request.lines[0]!.netAmount = '0.03'
    const full = evaluateFinanceNativeCorrectionRules(request); expectCredit(full)
    assert.equal(full.grossAmount, '0.04'); assert.equal(full.taxAmount, '0.01')
  }
  const original = fixture('CZ'); original.draft.lines[0]!.unitPrice = entered('1.03'); recalculate(original)
  const request = correction(original); request.lines[0]!.netAmount = '1.00'
  const first = evaluateFinanceNativeCorrectionRules(request); expectCredit(first); assert.equal(first.taxAmount, '0.21')
  request.priorCredits = first.cumulativeCredits; request.lines[0]!.netAmount = '0.03'
  const last = evaluateFinanceNativeCorrectionRules(request); expectCredit(last); assert.equal(last.taxAmount, '0.01')
})

test('correction case, dates, original state and capacities refuse rather than borrowing another line', () => {
  for (const correctionCase of ['increase', 'tax_error', 'bad_debt', 'void', 'other'] as const) {
    const value = correction(); value.correctionCase = correctionCase
    expectRefused(evaluateFinanceNativeCorrectionRules(value), 'correction_case_unsupported')
  }
  const cases: [((value: FinanceNativeCorrectionRuleInput) => void), string][] = [
    [v => { v.context.teamId = id(99) }, 'scope_mismatch'],
    [v => { v.originalDocument.issueDate = date(1) }, 'original_reference_invalid'],
    [v => { v.eventDate = '2026-10-31' }, 'correction_dates_invalid'],
    [v => { v.lines[0]!.netAmount = '101' }, 'correction_capacity_exceeded'],
    [v => { v.priorCredits = [] }, 'invalid_input'],
    [v => { v.priorCredits[0]!.taxComponents = [] }, 'correction_state_invalid'],
    [v => { v.priorCredits[0]!.netAmount = '50' }, 'correction_state_invalid'],
    [v => { v.lines.push(v.lines[0]!) }, 'correction_lines_invalid'],
    [v => { v.lines[0]!.lineId = 'unknown' }, 'correction_lines_invalid'],
    [v => { v.vatStatusUnchanged = false }, 'vat_status_unsupported'],
  ]
  for (const [change, code] of cases) {
    const value = correction(); change(value)
    expectRefused(evaluateFinanceNativeCorrectionRules(value), code)
  }
  const uk = correction(); uk.refundOrOffsetDate = date(1); uk.issueDate = date(14); uk.vatPeriodEnd = '2026-11-30'
  expectCredit(evaluateFinanceNativeCorrectionRules(uk)); uk.issueDate = date(15)
  expectRefused(evaluateFinanceNativeCorrectionRules(uk), 'issue_deadline_unsupported')
  const cz = correction(fixture('CZ')); cz.issueDate = date(16)
  expectCredit(evaluateFinanceNativeCorrectionRules(cz)); cz.issueDate = date(17)
  expectRefused(evaluateFinanceNativeCorrectionRules(cz), 'issue_deadline_unsupported')
  const multi = fixture(); multi.draft.lines.push({ ...multi.draft.lines[0]!, lineId: 'b' }); recalculate(multi)
  const exhausted = correction(multi); exhausted.priorCredits[0] = { lineId: 'a', netAmount: '100', taxComponents: [{ componentId: 'vat', amount: '20' }] }
  exhausted.lines[0]!.netAmount = '1'
  expectRefused(evaluateFinanceNativeCorrectionRules(exhausted), 'correction_capacity_exceeded')
  expectRefused(evaluateFinanceNativeCorrectionRules({ ...correction(), refundedAmount: '50' }), 'invalid_input')
})


test('accepted commitments bind exact issuer, draft, commercial facts and originating/current receipts', () => {
  const value = fixture()
  const first = evaluateFinanceNativeIssueRules(value); expectAccepted(first)
  const replay = evaluateFinanceNativeIssueRules(structuredClone(value)); expectAccepted(replay)
  assert.equal(first.evidence.inputHash, replay.evidence.inputHash)
  value.facts.issuerContact = 'changed@example.invalid'
  const changed = evaluateFinanceNativeIssueRules(value); expectAccepted(changed)
  assert.notEqual(first.evidence.inputHash, changed.evidence.inputHash)
  const request = correction()
  request.originalDocument.number = ' INV /2026/001 '
  const result = evaluateFinanceNativeCorrectionRules(request); expectCredit(result)
  assert.equal(result.originalDocument.number, request.originalDocument.number)
  assert.equal(result.evidence.context.operationId, id(4))
  assert.equal(result.context.operationId, id(20))
  assert.deepEqual(result.lineParticulars, [{ lineId: 'a', description: 'Completed consulting', quantity: '1' }])
  const replayCredit = evaluateFinanceNativeCorrectionRules(structuredClone(request)); expectCredit(replayCredit)
  assert.equal(result.inputHash, replayCredit.inputHash)
  request.context.operationId = id(30)
  const successor = evaluateFinanceNativeCorrectionRules(request); expectCredit(successor)
  assert.notEqual(result.inputHash, successor.inputHash)
  assert.equal(result.evidence.inputHash, successor.evidence.inputHash)
})

test('non-VAT KWD partials retain third decimals and JPY credits use whole units', () => {
  for (const currency of ['JPY', 'KWD'] as const) {
    const value = fixture('GB', false, currency)
    value.draft.lines[0]!.unitPrice = entered(currency === 'KWD' ? '1.003' : '3'); recalculate(value)
    const request = correction(value)
    request.lines[0]!.netAmount = currency === 'KWD' ? '0.001' : '1'
    const partial = evaluateFinanceNativeCorrectionRules(request); expectCredit(partial)
    assert.equal(partial.netAmount, request.lines[0]!.netAmount)
    assert.equal(partial.taxAmount, currency === 'KWD' ? '0.000' : '0')
    request.priorCredits = partial.cumulativeCredits
    request.lines[0]!.netAmount = currency === 'KWD' ? '1.002' : '2'
    const full = evaluateFinanceNativeCorrectionRules(request); expectCredit(full)
    assert.equal(full.netAmount, request.lines[0]!.netAmount)
  }
})

test('correction rejects tax-only, over-extent, changed registration and unsupported seven-year circumstances', () => {
  const value = correction(); value.lines[0]!.netAmount = '0'
  expectRefused(evaluateFinanceNativeCorrectionRules(value), 'correction_case_unsupported')
  value.lines[0]!.netAmount = '1'; value.lines[0]!.quantity = '2'
  expectRefused(evaluateFinanceNativeCorrectionRules(value), 'correction_lines_invalid')
  value.lines[0]!.quantity = '1'; value.original.facts.vatStatusValidThrough = date(0)
  expectRefused(evaluateFinanceNativeCorrectionRules(value), 'vat_status_unsupported')
  const cz = correction(fixture('CZ')); cz.eventDate = '2034-01-01'; cz.issueDate = '2034-01-01'
  expectRefused(evaluateFinanceNativeCorrectionRules(cz), 'correction_window_unsupported')
})


test('discount classification is explicit and Czech tax bases cannot undergo staged rounding', () => {
  const value = fixture('CZ'); value.draft.lines[0]!.discountPercent = entered('10'); recalculate(value)
  expectRefused(evaluateFinanceNativeIssueRules(value), 'scenario_unsupported')
  value.facts.discountTreatment = 'unconditional_before_tax'
  const accepted = evaluateFinanceNativeIssueRules(value); expectAccepted(accepted)
  assert.equal(accepted.evidence.calculation.grossAmount, '108.90')
  value.facts.discountTreatment = 'conditional'
  expectRefused(evaluateFinanceNativeIssueRules(value), 'scenario_unsupported')
  value.facts.discountTreatment = 'unconditional_before_tax'; value.draft.lines[0]!.unitPrice = entered('0.05')
  value.draft.lines[0]!.discountPercent = entered('50'); recalculate(value)
  expectRefused(evaluateFinanceNativeIssueRules(value), 'tax_base_rounding_unsupported')
})


test('credit retention uses corrective periods; unknown UK recognition never invents a tax-period clock', () => {
  const pending = evaluateFinanceNativeCorrectionRules(correction()); expectCredit(pending)
  assert.equal(pending.taxRecognitionPeriodPending, true)
  const cz = correction(fixture('CZ')); cz.eventDate = '2026-12-01'; cz.issueDate = '2026-12-02'
  cz.vatPeriodEnd = '2026-12-31'
  const result = evaluateFinanceNativeCorrectionRules(cz); expectCredit(result)
  assert.equal(result.minimumRetainThrough, '2036-12-31')
  assert.equal(result.evidence.minimumRetainThrough, '2036-11-30')
  assert.equal(result.taxRecognitionPeriodPending, true)
  cz.vatPeriodEnd = null
  expectRefused(evaluateFinanceNativeCorrectionRules(cz), 'retention_period_invalid')
})


test('a Czech DIČ alone neither establishes VAT registration nor turns non-VAT amounts into zero-rate sales', () => {
  const value = fixture('CZ', false)
  value.issuer.business.taxRegistrations = [{ scheme: 'CZ_DIC', value: 'CZ12345678' }]
  const result = evaluateFinanceNativeIssueRules(value); expectAccepted(result)
  assert.equal(result.evidence.taxTreatment, 'non_registered_domestic')
  assert.equal(result.evidence.localVat, null)
  assert.deepEqual(result.evidence.calculation.lines[0]?.taxComponents, [])
  value.facts.taxTreatment = 'domestic_standard'
  expectRefused(evaluateFinanceNativeIssueRules(value), 'vat_status_unsupported')
})


test('field failures identify missing particulars and the unsupported foreign-VAT policy together', () => {
  const value = fixture('CZ'); value.issuer.business.postalAddress!.postalCode = undefined
  value.facts.recipientKind = 'consumer'; value.draft.terms = null
  const result = evaluateFinanceNativeIssueRules(value); expectRefused(result, 'issuer_incomplete')
  if (result.status !== 'refused') return
  for (const path of [['issuer', 'business', 'postalAddress', 'postalCode'], ['facts', 'recipientKind'], ['draft', 'terms']])
    assert.ok(result.failures.some(failure => JSON.stringify(failure.path) === JSON.stringify(path)))
  const fx = evaluateFinanceNativeIssueRules(fixture('GB', true, 'EUR'))
  expectRefused(fx, 'local_tax_fx_missing'); expectRefused(fx, 'vat_fx_policy_unsupported')
})


test('UK ordinary tax-point method needs dated evidence and never coerces elected-out facts', () => {
  for (const basis of [null, { method: 'elected_basic' as const, validFrom: '2026-01-01',
    validThrough: null, evidenceReference: id(9) }, { method: 'invoice_within_14_days' as const,
    validFrom: date(1), validThrough: null, evidenceReference: id(9) },
  { method: 'invoice_within_14_days' as const, validFrom: '2026-01-01',
    validThrough: '2026-10-31', evidenceReference: id(9) }]) {
    const value = fixture(); value.facts.ukTaxPointBasis = basis
    const before = structuredClone(value)
    expectRefused(evaluateFinanceNativeIssueRules(value), 'tax_point_basis_unsupported')
    assert.deepEqual(value, before)
  }
  const elected = fixture(); elected.draft.issueDate = entered(date(9))
  elected.facts.plannedAvailabilityDate = date(9)
  elected.facts.ukTaxPointBasis!.method = 'elected_basic'
  expectRefused(evaluateFinanceNativeIssueRules(elected), 'tax_point_basis_unsupported')
  elected.facts.taxPointDate = date(9)
  expectRefused(evaluateFinanceNativeIssueRules(elected), 'tax_point_basis_unsupported')
})

test('Czech corrective event retention never establishes recipient-effort recognition', () => {
  const value = correction(fixture('CZ'))
  value.eventDate = '2026-11-30'; value.issueDate = '2026-12-01'; value.vatPeriodEnd = '2026-11-30'
  const result = evaluateFinanceNativeCorrectionRules(value); expectCredit(result)
  assert.equal(result.correctionDate, '2026-11-30')
  assert.equal(result.recognition, 'requires_recipient_availability_efforts')
  assert.equal(result.taxRecognitionPeriodPending, true)
  assert.equal(result.minimumRetainThrough, '2036-11-30')
  for (const extra of [{ recipientEffortDate: '2026-12-02' }, { customerDownload: true },
    { plannedAvailabilityDate: '2026-12-01' }, { recipientEffortOutcome: 'failed' }])
    expectRefused(evaluateFinanceNativeCorrectionRules({ ...value, ...extra }), 'invalid_input')
})
