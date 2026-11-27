import assert from 'node:assert/strict'
import { FINANCE_NATIVE_ISSUER_RULESETS, FINANCE_NATIVE_NUMBERING_POLICY,
  type FinanceNativeIssueRuleInput, type FinanceNativeCorrectionRuleInput } from '@nessie/schemas/finance-native-rules'
import { calculateFinanceInvoice } from '../src/services/finance-money/invoice.js'
import { evaluateFinanceNativeCorrectionRules, evaluateFinanceNativeIssueRules } from '../src/services/finance-native-rules/index.js'
import { emptyCreditState } from '../src/services/finance-native-credit/history.js'

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const entered = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })
export function creditOriginalInput(price = '100', country: 'GB' | 'CZ' = 'GB'): FinanceNativeIssueRuleInput {
  const rule = FINANCE_NATIVE_ISSUER_RULESETS.find(value => value.issuingCountryCode === country)!
  const reference = { organizationId: id(1), teamId: id(2), provider: 'deepcrm' as const,
    authorityBindingId: id(3), nativeObjectId: 'business', nativeRecordId: 'synthetic-debtor' }
  const draft: FinanceNativeIssueRuleInput['draft'] = { schemaVersion: 1,
    billTo: { role: 'business', reference, commercial: { legalName: entered('Fictional debtor'),
      address: { lines: [entered('2 Fixture Street')], locality: entered('Fixture Town'),
        postalCode: entered('12345'), countryCode: entered(country) } } },
    serviceLocation: null, deliveryContact: null, payer: null, issuerIntent: {},
    currency: entered(country === 'GB' ? 'GBP' : 'CZK'), issueDate: entered('2026-11-08'),
    dueDate: entered('2026-12-08'), terms: entered('Agreed payment by 8 December 2026'), evidence: [],
    lines: [{ lineId: 'line-1', description: entered('Completed work'), quantity: entered('1'), unitPrice: entered(price),
      discountPercent: entered('0'), tax: entered({ mode: 'exclusive', components: [{ componentId: 'vat',
        ratePercent: country === 'GB' ? '20' : '21' }] }) }] }
  const original: FinanceNativeIssueRuleInput = { contractVersion: 1,
    context: { organizationId: id(1), teamId: id(2), operationId: id(4), actor: { type: 'user', id: id(5) } },
    issuer: { schemaVersion: 1,
      reference: { organizationId: id(1), teamId: id(2), issuerId: id(6), configurationVersion: 1 },
      business: { legalName: country === 'GB' ? 'Fictional Issuer Ltd' : 'Fictional Issuer s.r.o.',
        postalAddress: { lines: ['1 Fixture Street'], locality: 'Fixture Town', postalCode: '12345', countryCode: country },
        registrations: country === 'CZ' ? [{ scheme: 'CZ_ICO', value: '12345678' }] : [],
        taxRegistrations: [{ scheme: country === 'GB' ? 'GB_VAT' : 'CZ_DIC',
          value: country === 'GB' ? 'GB123456789' : 'CZ12345678' }] }, issuingCountryCode: country,
      defaultCurrencyCode: country === 'GB' ? 'GBP' : 'CZK', ruleset: rule.reference, retentionPolicy: rule.retentionPolicy },
    draft, calculation: calculateFinanceInvoice({ policyVersion: 'finance-line-half-up-v1', currency: draft.currency!.value,
      lines: draft.lines.map(line => ({ lineId: line.lineId, quantity: line.quantity.value,
        unitPrice: line.unitPrice.value,
        discountPercent: line.discountPercent.value, tax: line.tax.value })) }),
    facts: { legalForm: country === 'GB' ? 'uk_private_limited' : 'cz_sro', issuerEstablishedCountryCode: country,
      debtorEstablishedCountryCode: country, placeOfSupplyCountryCode: country,
      territory: country === 'GB' ? 'great_britain' : 'czech_republic', recipientKind: 'business', supplyKind: 'services',
      supplyStatus: 'completed', regime: 'ordinary', discountTreatment: 'none', earlierPaymentOrInvoice: false,
      supplyDate: '2026-11-08', taxPointDate: '2026-11-08', ukTaxPointBasis: country === 'GB' ? {
        method: 'invoice_within_14_days', validFrom: '2026-01-01', validThrough: null, evidenceReference: id(7) } : null,
      taxTreatment: 'domestic_standard', vatStatus: 'registered', vatStatusValidFrom: '2026-01-01',
      vatStatusValidThrough: null, issuerContact: 'billing@fixture.invalid',
      czechRegisterEntry: country === 'CZ' ? 'Fixture court, section C, file 1' : null,
      recipientTaxIdentifier: { status: 'not_allocated' }, dueDateBasis: 'agreed_date', electronicRecipientAgreement: true,
      plannedAvailabilityDate: '2026-11-08', accountingPeriodEnd: '2026-12-31', vatPeriodEnd: '2026-11-30',
      retentionExtensionThrough: null, legalHold: true, accountingResponsibilityReference: country === 'CZ' ? id(8) : null,
      localTaxFx: null }, numbering: { seriesId: id(9), issuerId: id(6), policy: FINANCE_NATIVE_NUMBERING_POLICY } }
  assert.equal(evaluateFinanceNativeIssueRules(original).status, 'accepted', 'fixture must use the real supported rules')
  return original
}
export function creditCorrectionInput(original: FinanceNativeIssueRuleInput,
  netAmount: string): FinanceNativeCorrectionRuleInput {
  return { contractVersion: 1, context: { ...original.context, operationId: id(10) }, original,
    originalDocument: { id: id(11), revision: 1, number: 'I/1', issueDate: '2026-11-08' },
    correctionCase: 'agreed_price_reduction', reason: 'Agreed reduction', eventDate: '2026-11-09', issueDate: '2026-11-09',
    vatStatusUnchanged: true, refundOrOffsetDate: null, accountingPeriodEnd: '2026-12-31',
    vatPeriodEnd: original.issuer.issuingCountryCode === 'CZ' ? '2026-11-30' : null,
    retentionExtensionThrough: null, legalHold: false, priorCredits: emptyCreditState(original.calculation),
    lines: [{ lineId: 'line-1', netAmount, quantity: '1' }], numbering: { ...original.numbering, seriesId: id(12) } }
}
export function acceptedCredit(input: FinanceNativeCorrectionRuleInput) {
  const result = evaluateFinanceNativeCorrectionRules(input)
  assert.equal(result.status, 'accepted', JSON.stringify(result))
  if (result.status !== 'accepted') throw Error('Expected supported synthetic correction')
  return { ...input.original.calculation, lines: result.lines, netAmount: result.netAmount,
    taxAmount: result.taxAmount, grossAmount: result.grossAmount }
}
