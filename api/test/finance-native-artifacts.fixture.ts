import assert from 'node:assert/strict'
import { FinanceNativeDocumentSchema } from '@nessie/schemas'
import { FinanceNativeDocumentEvidenceSchema, type FinanceNativeRuleSnapshot } from '@nessie/schemas/finance-native-operations'
import { FINANCE_NATIVE_ISSUER_RULESETS, FINANCE_NATIVE_NUMBERING_POLICY,
  type FinanceNativeIssueRuleInput } from '@nessie/schemas/finance-native-rules'
import { evaluateFinanceNativeIssueRules, evaluateFinanceNativeCorrectionRules } from '../src/services/finance-native-rules/index.js'
import { financeNativeHash } from '../src/services/finance-native-core/commitment.js'
import { financeNativeLegalRenderSource } from '../src/services/finance-native-core/rendering.js'
import { calculateFinanceInvoice } from '../src/services/finance-money/invoice.js'
import { FINANCE_NATIVE_RENDER_VERSION, type FinanceNativeRenderInput } from '../src/services/finance-native-render/contract.js'

export const artifactFixtureId = (value: number) => '10000000-0000-4000-8000-' + String(value).padStart(12, '0')
const id = artifactFixtureId
const field = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })
/** Supported synthetic commercial evidence only; it grants no human responsibility or live authority. */
export function financeNativeArtifactFixture(country: 'GB' | 'CZ' = 'CZ', credit = false): FinanceNativeRenderInput {
  const rule = FINANCE_NATIVE_ISSUER_RULESETS.find(value => value.issuingCountryCode === country)!
  const currency = country === 'CZ' ? 'CZK' : 'GBP'
  const reference = { organizationId: id(1), teamId: id(2), provider: 'deepcrm' as const,
    authorityBindingId: id(3), nativeObjectId: 'business', nativeRecordId: 'synthetic-debtor' }
  const issuer: FinanceNativeIssueRuleInput['issuer'] = { schemaVersion: 1 as const, reference: { organizationId: id(1), teamId: id(2),
    issuerId: id(5), configurationVersion: 1 }, business: { legalName: country === 'CZ' ? 'Dodavatel s.r.o.' : 'Issuer Ltd',
    postalAddress: { lines: ['1 Synthetic Street'], locality: 'Synthetic City',
      postalCode: country === 'CZ' ? '110 00' : 'AB1 2CD', countryCode: country },
    registrations: country === 'CZ' ? [{ scheme: 'CZ_ICO', value: '12345678' }] : [], taxRegistrations: [] },
  issuingCountryCode: country, defaultCurrencyCode: currency,
  ruleset: rule.reference, retentionPolicy: rule.retentionPolicy }
  const content: FinanceNativeIssueRuleInput['draft'] = { schemaVersion: 1 as const, billTo: { role: 'business' as const, reference,
    commercial: { legalName: field('Žluťoučký kůň s.r.o.'), address: { lines: [field('2 Synthetic Street')],
      locality: field('Synthetic City'), postalCode: field(country === 'CZ' ? '251 01' : 'AB2 3EF'),
      countryCode: field(country) } } },
  payer: null, deliveryContact: null, serviceLocation: null, issuerIntent: {},
  currency: field(currency), issueDate: field('2026-11-08'), dueDate: field('2026-11-30'),
  terms: field('Synthetic record. Do not pay.'),
  lines: [{ lineId: 'line-1', description: field('Příliš žluťoučký kůň úpěl ďábelské ódy.'),
    quantity: field('2'), unitPrice: field('50'), discountPercent: field('0'),
    tax: field({ mode: 'none' as const }) }], evidence: [] }
  const calculation = calculateFinanceInvoice({ policyVersion: 'finance-line-half-up-v1', currency,
    lines: [{ lineId: 'line-1', quantity: '2', unitPrice: '50', discountPercent: '0', tax: { mode: 'none' } }] })
  const input: FinanceNativeIssueRuleInput = { contractVersion: 1,
    context: { organizationId: id(1), teamId: id(2), operationId: id(10), actor: { type: 'user', id: id(11) } },
    issuer, draft: content, calculation,
    numbering: { seriesId: id(12), issuerId: id(5), policy: FINANCE_NATIVE_NUMBERING_POLICY },
    facts: { legalForm: country === 'CZ' ? 'cz_sro' : 'uk_private_limited',
      issuerEstablishedCountryCode: country, debtorEstablishedCountryCode: country, placeOfSupplyCountryCode: country,
      territory: country === 'CZ' ? 'czech_republic' : 'great_britain', recipientKind: 'business', supplyKind: 'services',
      supplyStatus: 'completed', regime: 'ordinary', discountTreatment: 'none', earlierPaymentOrInvoice: false,
      supplyDate: '2026-11-07', taxPointDate: null, taxTreatment: 'non_registered_domestic',
      vatStatus: 'non_registered', vatStatusValidFrom: '2026-01-01', vatStatusValidThrough: null,
      issuerContact: 'accounts@synthetic.invalid',
      czechRegisterEntry: country === 'CZ' ? 'Městský soud v Praze, oddíl C, vložka SYN-123' : null,
      recipientTaxIdentifier: { status: 'not_allocated' }, dueDateBasis: 'agreed_date',
      electronicRecipientAgreement: true, plannedAvailabilityDate: '2026-11-08',
      accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null, retentionExtensionThrough: null, legalHold: true,
      accountingResponsibilityReference: country === 'CZ' ? id(13) : null, localTaxFx: null, ukTaxPointBasis: null } }
  const result = evaluateFinanceNativeIssueRules(input)
  assert.equal(result.status, 'accepted', JSON.stringify(result))
  if (result.status !== 'accepted') throw Error('Unsupported fixture')
  const base = { id: id(4), kind: 'invoice' as const, authority: { issuer: issuer.reference,
    ledger: { kind: 'native' as const, ledgerId: id(7), organizationId: id(1), teamId: id(2) } },
  issuerConfiguration: issuer, economicDebtor: reference, seriesId: id(12), seriesNumber: '1', number: 'SYN/1',
  issueDate: '2026-11-08', content, calculation,
  policies: { ruleset: rule.reference, tax: rule.taxPolicy, rounding: rule.roundingPolicy,
    numbering: rule.numberingPolicy, correction: rule.correctionPolicy, retention: rule.retentionPolicy },
  evidenceHash: '', operationId: id(10),
  association: { id: id(9), documentId: id(4), revision: 1, client: reference,
    reason: 'Original accepted association', operationId: id(10) }, sourceDraftId: id(8), sourceDraftRevision: 1 }
  let rules: FinanceNativeRuleSnapshot = { kind: 'invoice', input, result }
  let document: unknown = base
  if (credit) {
    const correction = { contractVersion: 1 as const,
      context: { ...input.context, operationId: id(20) }, original: input,
      originalDocument: { id: base.id, revision: 1, number: base.number, issueDate: base.issueDate },
      correctionCase: 'agreed_price_reduction' as const, reason: 'Agreed synthetic reduction',
      eventDate: '2026-11-09', issueDate: '2026-11-10', vatStatusUnchanged: true, refundOrOffsetDate: null,
      accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null, retentionExtensionThrough: null, legalHold: true,
      priorCredits: [{ lineId: 'line-1', netAmount: '0.00', taxComponents: [] }],
      lines: [{ lineId: 'line-1', netAmount: '10.00', quantity: '2' }],
      numbering: { ...input.numbering, seriesId: id(21) } }
    const accepted = evaluateFinanceNativeCorrectionRules(correction)
    assert.equal(accepted.status, 'accepted', JSON.stringify(accepted))
    if (accepted.status !== 'accepted') throw Error('Unsupported correction fixture')
    rules = { kind: 'credit', input: correction, result: accepted }
    const shared: Partial<typeof base> = { ...base }
    delete shared.sourceDraftId; delete shared.sourceDraftRevision
    document = { ...shared, id: id(22), kind: 'credit', originalInvoiceId: base.id, reason: correction.reason,
      operationId: id(20), seriesId: id(21), number: 'C/SYN/1', issueDate: correction.issueDate,
      content: { ...content, issueDate: field(correction.issueDate) },
      calculation: { ...calculation, lines: accepted.lines, netAmount: accepted.netAmount,
        taxAmount: accepted.taxAmount, grossAmount: accepted.grossAmount },
      association: { ...base.association, id: id(23), documentId: id(22), operationId: id(20) } }
  }
  const raw = document as { id: string; operationId: string }
  const body = { documentId: raw.id, operationId: raw.operationId, rules,
    minimumRetainThrough: result.evidence.minimumRetainThrough, legalHold: true,
    preparation: { kind: 'accepted_commercial_content', customerAvailability: 'not_evidenced' } }
  const evidence = FinanceNativeDocumentEvidenceSchema.parse({ ...body, evidenceHash: financeNativeHash(body) })
  return { renderVersion: FINANCE_NATIVE_RENDER_VERSION, locale: country === 'CZ' ? 'cs-CZ' : 'en-GB',
    legalSource: financeNativeLegalRenderSource(FinanceNativeDocumentSchema.parse({ ...raw,
      evidenceHash: evidence.evidenceHash }), evidence) }
}
