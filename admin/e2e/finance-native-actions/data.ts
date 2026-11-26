import { FinanceDraftContentSchema, FinanceDraftRecordSchema, FinanceNativeCalculationSchema,
  type FinanceNativeReceipt } from '@nessie/schemas'
import { FINANCE_NATIVE_ISSUER_RULESETS, FINANCE_NATIVE_NUMBERING_POLICY } from '@nessie/schemas/finance-native-rules'
import { NativeActionContextSchema, type NativeActionCommand,
  type NativeActionContext, type NativeActionReview } from '../../src/facades/finance-native-actions/contracts'

/** Synthetic local evaluation data only. No authority carrier, legal issue or customer delivery. */
export const nativeActionId = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const entered = <T,>(value: T) => ({ value, source: { kind: 'entered' as const } })
export const makeNativeActionsData = (country: 'GB' | 'CZ' = 'GB',
  scope = { organizationId: nativeActionId(1), teamId: nativeActionId(2) }) => {
  const rule = FINANCE_NATIVE_ISSUER_RULESETS.find(row => row.issuingCountryCode === country)!
  const currency = country === 'GB' ? 'GBP' : 'CZK'
  const reference = { ...scope, provider: 'deepcrm' as const, authorityBindingId: nativeActionId(3),
    nativeObjectId: 'business', nativeRecordId: 'synthetic-debtor' }
  const issuerReference = { ...scope, issuerId: nativeActionId(4), configurationVersion: 1 }
  const configuration = { schemaVersion: 1, reference: issuerReference, issuingCountryCode: country,
    defaultCurrencyCode: currency, ruleset: rule.reference, retentionPolicy: rule.retentionPolicy,
    business: { legalName: country === 'GB' ? 'Synthetic Issuer Ltd' : 'Synthetic Issuer s.r.o.',
      postalAddress: { lines: ['1 Test Street'], locality: 'Test Town', countryCode: country, postalCode: '12345' },
      registrations: country === 'CZ' ? [{ scheme: 'CZ_ICO', value: '12345678' }] : [],
      taxRegistrations: [{ scheme: country === 'GB' ? 'GB_VAT' : 'CZ_DIC',
        value: country === 'GB' ? 'GB123456789' : 'CZ12345678' }] } }
  const commercialProfile = { legalForm: country === 'GB' ? 'uk_private_limited' : 'cz_sro',
    issuerEstablishedCountryCode: country, territory: country === 'GB' ? 'great_britain' : 'czech_republic',
    regime: 'ordinary', vatStatus: 'registered', vatStatusValidFrom: '2026-01-01', vatStatusValidThrough: null,
    issuerContact: 'fixture@example.invalid', czechRegisterEntry: country === 'CZ' ? 'Test court, section C, file 1' : null,
    accountingResponsibilityReference: country === 'CZ' ? nativeActionId(5) : null,
    ukTaxPointBasis: country === 'GB' ? { method: 'invoice_within_14_days', validFrom: '2026-01-01',
      validThrough: null, evidenceReference: nativeActionId(6) } : null }
  const issuer = { configuration, commercialProfile, configurationHash: 'a'.repeat(64),
    operationId: nativeActionId(7), issueReadiness: 'unavailable' }
  const rate = country === 'GB' ? '20' : '21'
  const calculation = FinanceNativeCalculationSchema.parse({ policyVersion: 'finance-line-half-up-v1',
    currencyCatalogueVersion: 'finance-currencies-v1', currency, precision: 2,
    netAmount: '100.00', taxAmount: rate + '.00', grossAmount: country === 'GB' ? '120.00' : '121.00',
    lines: [{ lineId: 'consulting', netAmount: '100.00', grossAmount: country === 'GB' ? '120.00' : '121.00',
      taxComponents: [{ componentId: 'vat', amount: rate + '.00' }] }] })
  const content = FinanceDraftContentSchema.parse({ schemaVersion: 1,
    billTo: { role: 'business', reference, commercial: { legalName: entered('Original Debtor Ltd'),
      address: { lines: [entered('2 Test Street')], locality: entered('Test Town'),
        postalCode: entered('12345'), countryCode: entered(country) } } },
    payer: { role: 'business', reference: { ...reference, nativeRecordId: 'synthetic-payer' },
      commercial: { legalName: entered('Separate Payer Ltd') } },
    deliveryContact: null, serviceLocation: null, issuerIntent: {}, currency: entered(currency),
    issueDate: entered('2026-11-08'), dueDate: entered('2026-12-08'), terms: entered('Agreed 8 December 2026'),
    lines: [{ lineId: 'consulting', description: entered('Completed consulting'), quantity: entered('1'),
      unitPrice: entered('100'), discountPercent: entered('0'),
      tax: entered({ mode: 'exclusive', components: [{ componentId: 'vat', ratePercent: rate }] }) }], evidence: [] })
  const draft = FinanceDraftRecordSchema.parse({ ...scope, id: nativeActionId(8), revision: 1,
    createdAt: '2026-11-08T00:00:00Z', savedAt: '2026-11-08T00:00:00Z', deletedAt: null, content, preview: calculation,
    validation: { issueReadiness: 'unavailable', obligation: false, reasons: ['jurisdiction_rules_unavailable'] },
    referenceObservations: [{ reference, role: 'business', authorityVersion: '1', schemaVersion: '1',
      recordVersion: '1', observedAt: '2026-11-08T00:00:00Z' }],
    lastSavedReceipt: { operationId: nativeActionId(9), key: nativeActionId(9), contractVersion: 1,
      inputHash: 'b'.repeat(64), draftId: nativeActionId(8), revision: 1, action: 'create', outcome: 'committed',
      committedAt: '2026-11-08T00:00:00Z', actor: { type: 'user', id: nativeActionId(10), subject: null }, eventSequence: '1' } })
  const common = { ledgerId: nativeActionId(11), issuer }
  const series = (kind: 'invoice' | 'credit') => ({ id: nativeActionId(kind === 'invoice' ? 12 : 13),
    ledgerId: common.ledgerId, issuerId: issuerReference.issuerId, kind, prefix: kind === 'invoice' ? 'I/' : 'C/',
    firstNumber: '1', nextNumber: '1', numberingPolicy: FINANCE_NATIVE_NUMBERING_POLICY })
  const invoice = NativeActionContextSchema.parse({ ...common, kind: 'invoice', draft, draftHash: 'c'.repeat(64),
    series: [series('invoice')] })
  const credit = NativeActionContextSchema.parse({ ...common, kind: 'credit', correctionSequence: '0',
    series: [series('credit')], remainingLines: [{ lineId: 'consulting', netAmount: '100.00' }],
    original: { id: nativeActionId(14), kind: 'invoice', sourceDraftId: draft.id, sourceDraftRevision: 1,
      authority: { issuer: issuerReference, ledger: { kind: 'native', ...scope, ledgerId: common.ledgerId } },
      issuerConfiguration: configuration, economicDebtor: reference, seriesId: nativeActionId(12), seriesNumber: '1',
      number: 'I/1', issueDate: '2026-11-08', content, calculation,
      policies: { ruleset: rule.reference, tax: rule.taxPolicy, rounding: rule.roundingPolicy,
        numbering: rule.numberingPolicy, correction: rule.correctionPolicy, retention: rule.retentionPolicy },
      evidenceHash: 'd'.repeat(64), operationId: nativeActionId(15), association: { id: nativeActionId(16),
        documentId: nativeActionId(14), revision: 1, client: reference, reason: 'Synthetic original',
        operationId: nativeActionId(15) } } })
  const fields = { seriesId: nativeActionId(12), debtorEstablishedCountryCode: country,
    placeOfSupplyCountryCode: country, recipientKind: 'business', supplyKind: 'services', supplyStatus: 'completed',
    discountTreatment: 'none', earlierPaymentOrInvoice: 'no', supplyDate: '2026-11-08', taxPointDate: '2026-11-08',
    taxTreatment: 'domestic_standard', recipientTaxIdentifierStatus: 'not_allocated',
    dueDateBasis: 'agreed_date', electronicRecipientAgreement: 'yes', plannedAvailabilityDate: '2026-11-08',
    accountingPeriodEnd: '2026-12-31', vatPeriodEnd: '2026-11-30', legalHold: 'no' }
  return { invoice, credit, fields, rule, calculation }
}
/** Synthetic projections of the actual source-only service results. No country result is invented. */
export const makeNativeActionReview = (context: NativeActionContext,
  input: NativeActionCommand): NativeActionReview => {
  if (input.kind === 'invoice' && context.kind === 'invoice') return { ...input, inputHash: 'f'.repeat(64),
    issueReadiness: 'unavailable', calculation: context.draft.preview!, preparation: {
      kind: 'reviewed_saved_intent', command: input.command, inputHash: 'f'.repeat(64),
      draft: context.draft.content, calculation: context.draft.preview!,
      issuer: context.issuer, series: context.series[0]!,
      countryEvaluation: 'requires_native_operation', issueReadiness: 'unavailable', customerAvailability: 'not_evidenced',
      blockers: ['actual_correction_service_required', 'legal_lifecycle_admission_required',
        'durable_retention_admission_required', 'source_commit_fence_required',
        'policy_commit_fence_required', 'protected_artifact_admission_required'],
    } }
  if (input.kind !== 'credit' || context.kind !== 'credit') throw new Error('Wrong fixture context')
  return { ...input, inputHash: 'f'.repeat(64), calculation: null, issueReadiness: 'unavailable', originalReview: {
    ledgerId: context.ledgerId, originalInvoice: { id: context.original.id, number: context.original.number,
      issueDate: context.original.issueDate, issuer: context.original.issuerConfiguration.reference,
      economicDebtor: context.original.economicDebtor, content: context.original.content,
      calculation: context.original.calculation, minimumRetainThrough: '2036-12-31', legalHold: false },
    expectedCorrectionSequence: context.correctionSequence,
    priorCredits: context.original.calculation.lines.map(line => ({ lineId: line.lineId, netAmount: '0.00',
      taxComponents: line.taxComponents.map(tax => ({ componentId: tax.componentId, amount: '0.00' })) })),
    capacityBasis: 'cumulative_issued_components', customerAvailability: 'not_asserted', issueReadiness: 'unavailable',
  } }
}
export const nativeFixtureReceipt = (review: NativeActionReview): FinanceNativeReceipt => ({ id: nativeActionId(18),
  ledgerId: review.command.ledgerId, key: review.command.key, contractVersion: 1,
  action: review.kind === 'invoice' ? 'invoice.issue' : 'credit.issue', inputHash: review.inputHash,
  resultId: nativeActionId(19), actor: { humanSubject: 'synthetic-local-evaluation', agentId: null },
  outcome: 'committed', sequence: '1', knownAt: '2026-11-08T00:00:00Z', effectiveAt: '2026-11-08T00:00:00Z' })
