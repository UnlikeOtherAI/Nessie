import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { Client } from 'pg'
import { FinanceDraftContentSchema, FinanceIssuerConfigurationSchema,
  type FinanceDraftContent } from '@nessie/schemas'
import { FINANCE_NATIVE_ISSUER_RULESETS, FinanceNativeIssueRuleInputSchema,
  FinanceNativeCorrectionRuleInputSchema, type FinanceNativeCommercialFacts,
  type FinanceNativeCorrectionRuleInput } from '@nessie/schemas/finance-native-rules'
import { FinanceNativeDocumentEvidenceSchema, FinanceNativeIssuerCommercialProfileSchema,
  type FinanceNativeDocumentEvidence } from '@nessie/schemas/finance-native-operations'
import { minorAmount } from '../src/services/finance-money/exact.js'
import { calculateFinanceInvoice } from '../src/services/finance-money/invoice.js'
import { evaluateFinanceNativeIssueRules, evaluateFinanceNativeCorrectionRules } from '../src/services/finance-native-rules/index.js'
import { financeNativeHash } from '../src/services/finance-native-core/commitment.js'
import { creditOriginalInput } from './finance-native-credit.fixture.js'

export type NativeReadAmounts = [string, string, string]
const entered = <T>(value: T) => ({ value, source: { kind: 'entered' as const } })
export const nativeReadIssuerName = 'Synthetic reader issuer Ltd'
/** Synthetic GB commercial evidence, never a human admission, legal issue or customer-delivery claim. */
export function nativeReadIssuer(reference: { organizationId: string; teamId: string; issuerId: string;
  configurationVersion: number }, registered = true, country: 'GB' | 'CZ' = 'GB') {
  const rule = FINANCE_NATIVE_ISSUER_RULESETS.find(value => value.issuingCountryCode === country)!
  const czech = country === 'CZ' ? creditOriginalInput('100', 'CZ') : undefined
  const configuration = FinanceIssuerConfigurationSchema.parse(czech ? { ...czech.issuer, reference } : {
    schemaVersion: 1, reference,
    business: { legalName: nativeReadIssuerName, postalAddress: { lines: ['1 Fixture Street'],
      locality: 'Fixture Town', postalCode: 'AB1 2CD', countryCode: 'GB' }, registrations: [],
    taxRegistrations: registered ? [{ scheme: 'GB_VAT', value: 'GB123456789' }] : [] },
    issuingCountryCode: 'GB', defaultCurrencyCode: 'GBP', ruleset: rule.reference, retentionPolicy: rule.retentionPolicy })
  const taxPeriodEnd = (date: string) => new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 0))
    .toISOString().slice(0, 10)
  const facts = (date: string): FinanceNativeCommercialFacts => czech ? {
    ...czech.facts, supplyDate: date, taxPointDate: date,
    plannedAvailabilityDate: date, vatPeriodEnd: taxPeriodEnd(date),
  } : ({ legalForm: 'uk_private_limited',
    issuerEstablishedCountryCode: 'GB', debtorEstablishedCountryCode: 'GB', placeOfSupplyCountryCode: 'GB',
    territory: 'great_britain', recipientKind: 'business', supplyKind: 'services', supplyStatus: 'completed',
    regime: 'ordinary', discountTreatment: 'none', earlierPaymentOrInvoice: false, supplyDate: date,
    taxPointDate: registered ? date : null, taxTreatment: registered ? 'domestic_standard' : 'non_registered_domestic',
    vatStatus: registered ? 'registered' : 'non_registered', vatStatusValidFrom: '2026-01-01',
    vatStatusValidThrough: null, issuerContact: 'accounts@fixture.invalid', czechRegisterEntry: null,
    recipientTaxIdentifier: { status: 'not_allocated' }, dueDateBasis: 'agreed_date',
    electronicRecipientAgreement: true, plannedAvailabilityDate: date, accountingPeriodEnd: '2026-12-31',
    vatPeriodEnd: registered ? taxPeriodEnd(date) : null,
    retentionExtensionThrough: null, legalHold: true, accountingResponsibilityReference: null,
    localTaxFx: null, ukTaxPointBasis: basis })
  const basis = registered ? { method: 'invoice_within_14_days' as const, validFrom: '2026-01-01',
    validThrough: null, evidenceReference: randomUUID() } : null
  const dated = facts('2026-11-08')
  const commercialProfile = FinanceNativeIssuerCommercialProfileSchema.parse(Object.fromEntries(
    ['legalForm', 'issuerEstablishedCountryCode', 'territory', 'regime', 'vatStatus', 'vatStatusValidFrom',
      'vatStatusValidThrough', 'issuerContact', 'czechRegisterEntry', 'accountingResponsibilityReference', 'ukTaxPointBasis']
      .map(key => [key, dated[key as keyof FinanceNativeCommercialFacts]])))
  const policies = { ruleset: rule.reference, tax: rule.taxPolicy, rounding: rule.roundingPolicy,
    numbering: rule.numberingPolicy, correction: rule.correctionPolicy, retention: rule.retentionPolicy }
  return { configuration, commercialProfile, facts, policies, registered }
}
export type NativeReadIssuer = ReturnType<typeof nativeReadIssuer>
export function nativeReadCommercialContent(content: FinanceDraftContent, date: string, registered = true,
  currency = 'GBP', country: 'GB' | 'CZ' = 'GB'): FinanceDraftContent {
  const due = new Date(Date.parse(date + 'T00:00:00Z') + 14 * 86400000).toISOString().slice(0, 10)
  return FinanceDraftContentSchema.parse({ ...content, currency: entered(currency), issueDate: entered(date),
    dueDate: entered(due), terms: entered('Agreed payment by ' + due), billTo: { ...content.billTo,
      commercial: { ...content.billTo.commercial, address: { lines: [entered('2 Fixture Street')],
        locality: entered('Fixture Town'), postalCode: entered(country === 'CZ' ? '12345' : 'AB1 2CD'),
        countryCode: entered(country) } } },
    lines: content.lines.map(line => ({ ...line, tax: entered(registered ? { mode: 'exclusive',
      components: [{ componentId: 'vat', ratePercent: country === 'CZ' ? '21' : '20' }] } : { mode: 'none' }) })) })
}
const seal = (body: Omit<FinanceNativeDocumentEvidence, 'evidenceHash'>) =>
  FinanceNativeDocumentEvidenceSchema.parse({ ...body, evidenceHash: financeNativeHash(body) })
const preparation = { kind: 'accepted_commercial_content', customerAvailability: 'not_evidenced' } as const
export function nativeReadIssueEvidence(issuer: NativeReadIssuer, content: FinanceDraftContent,
  documentId: string, operationId: string, actorId: string, seriesId: string) {
  const input = FinanceNativeIssueRuleInputSchema.parse({ contractVersion: 1,
    context: { organizationId: issuer.configuration.reference.organizationId,
      teamId: issuer.configuration.reference.teamId, operationId, actor: { type: 'user', id: actorId } },
    issuer: issuer.configuration, draft: content, facts: issuer.facts(content.issueDate!.value),
    calculation: calculateFinanceInvoice({ policyVersion: 'finance-line-half-up-v1', currency: content.currency!.value,
      lines: content.lines.map(line => ({ lineId: line.lineId, quantity: line.quantity.value,
        unitPrice: line.unitPrice.value, discountPercent: line.discountPercent.value, tax: line.tax.value })) }),
    numbering: { seriesId, issuerId: issuer.configuration.reference.issuerId, policy: issuer.policies.numbering } })
  const result = evaluateFinanceNativeIssueRules(input)
  assert.equal(result.status, 'accepted', JSON.stringify(result))
  if (result.status !== 'accepted') throw Error('Unsupported synthetic issue')
  return seal({ documentId, operationId, rules: { kind: 'invoice', input, result },
    minimumRetainThrough: result.evidence.minimumRetainThrough, legalHold: result.evidence.legalHold, preparation })
}
export async function nativeReadCorrectionInput(client: Client, ledgerId: string,
  original: { id: string; evidence: FinanceNativeDocumentEvidence }, operationId: string, actorId: string,
  seriesId: string, netAmount: string): Promise<FinanceNativeCorrectionRuleInput> {
  assert.equal(original.evidence.rules.kind, 'invoice')
  if (original.evidence.rules.kind !== 'invoice') throw Error('Expected original invoice')
  const issue = original.evidence.rules.input
  const number = (await client.query<{ number: string }>(
    'SELECT number FROM finance_native_documents WHERE ledger_id=$1 AND id=$2', [ledgerId, original.id])).rows[0]!.number
  const components = (await client.query<{ line_id: string; kind: string; component_id: string; amount: string }>(
    'SELECT cc.line_id,cc.kind,cc.component_id,trim_scale(sum(cc.amount))::text amount FROM finance_native_documents c ' +
    'JOIN finance_native_document_components cc ON cc.ledger_id=c.ledger_id AND cc.document_id=c.id ' +
    'WHERE c.ledger_id=$1 AND c.original_invoice_id=$2 GROUP BY cc.line_id,cc.kind,cc.component_id',
    [ledgerId, original.id])).rows
  const consumed = (lineId: string, kind: string, componentId: string) =>
    components.find(row => row.line_id === lineId && row.kind === kind && row.component_id === componentId)?.amount ?? '0'
  return FinanceNativeCorrectionRuleInputSchema.parse({ contractVersion: 1,
    context: { ...issue.context, operationId, actor: { type: 'user', id: actorId } }, original: issue,
    originalDocument: { id: original.id, revision: 1, number, issueDate: issue.draft.issueDate!.value },
    correctionCase: 'agreed_price_reduction', reason: 'Recorded correction', eventDate: issue.draft.issueDate!.value,
    issueDate: issue.draft.issueDate!.value, vatStatusUnchanged: true, refundOrOffsetDate: null,
    accountingPeriodEnd: '2026-12-31', vatPeriodEnd: null, retentionExtensionThrough: null, legalHold: false,
    priorCredits: issue.calculation.lines.map(line => ({ lineId: line.lineId,
      netAmount: consumed(line.lineId, 'net', ''), taxComponents: line.taxComponents.map(tax => ({
        componentId: tax.componentId, amount: consumed(line.lineId, 'tax', tax.componentId) })) })),
    lines: [{ lineId: 'line-1', quantity: issue.draft.lines[0]!.quantity.value, netAmount }],
    numbering: { ...issue.numbering, seriesId } })
}
export function nativeReadCreditEvidence(input: FinanceNativeCorrectionRuleInput,
  documentId: string, original: FinanceNativeDocumentEvidence) {
  const result = evaluateFinanceNativeCorrectionRules(input)
  assert.equal(result.status, 'accepted', JSON.stringify(result))
  if (result.status !== 'accepted') throw Error('Unsupported synthetic correction')
  return seal({ documentId, operationId: input.context.operationId, rules: { kind: 'credit', input, result },
    minimumRetainThrough: [original.minimumRetainThrough, result.minimumRetainThrough].sort().at(-1)!,
    legalHold: original.legalHold || result.legalHold, preparation })
}
export async function persistNativeReadEvidence(client: Client, ledgerId: string,
  evidence: FinanceNativeDocumentEvidence) {
  await client.query('INSERT INTO finance_native_document_evidence(ledger_id,document_id,operation_id,rules,' +
    'evidence_hash,minimum_retain_through,legal_hold,preparation) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
  [ledgerId, evidence.documentId, evidence.operationId, evidence.rules, evidence.evidenceHash,
    evidence.minimumRetainThrough, evidence.legalHold, evidence.preparation])
}
export function assertNativeReadAmounts(evidence: FinanceNativeDocumentEvidence, amounts: NativeReadAmounts) {
  const calculation = evidence.rules.kind === 'invoice' ? evidence.rules.input.calculation : evidence.rules.result
  const currency = evidence.rules.kind === 'invoice' ? evidence.rules.input.calculation.currency
    : evidence.rules.input.original.calculation.currency
  assert.deepEqual(amounts.map(value => minorAmount(currency, value)),
    [calculation.netAmount, calculation.taxAmount, calculation.grossAmount].map(value =>
      minorAmount(currency, value)))
  return evidence.rules.kind === 'invoice' ? evidence.rules.input.calculation : {
    ...evidence.rules.input.original.calculation, lines: evidence.rules.result.lines,
    netAmount: calculation.netAmount, taxAmount: calculation.taxAmount, grossAmount: calculation.grossAmount }
}
