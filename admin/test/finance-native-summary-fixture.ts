import { FinanceNativeDocumentSchema, FinanceNativeInvoiceBalanceSchema, type FinanceCurrency } from '@nessie/schemas'
import type { FinanceScheduleOutput } from '@nessie/schemas/finance-schedule'
import type { NativeSummaryPoint } from '../src/facades/finance-native-summary/model'

export const nativeSummaryId = (number: number) => '13000000-0000-4000-8000-' + String(number).padStart(12, '0')
export const summaryClient = { organizationId: nativeSummaryId(1), teamId: nativeSummaryId(2), provider: 'deepcrm' as const,
  authorityBindingId: nativeSummaryId(3), nativeObjectId: 'people/exact', nativeRecordId: 'same name?one' }
export const summaryPoint: NativeSummaryPoint = { ledgerId: nativeSummaryId(4),
  organizationId: summaryClient.organizationId, teamId: summaryClient.teamId, throughSequence: '30',
  knownThrough: '2026-11-08T12:00:00.000Z', effectiveThrough: '2026-11-08T12:00:00.000Z' }
export const summaryCoverage = () => ({ basis: 'native_recorded_only', point: { ...summaryPoint },
  externalBooks: 'not_assessed', disputes: 'unavailable', principal: 'complete', payments: 'complete',
  credits: 'complete', associations: 'complete', refunds: 'complete' })
/** Synthetic read-only records exercise UI boundaries; they are not legal issue or authority evidence. */
export const summaryDocument = (id = nativeSummaryId(10), currency: FinanceCurrency = 'GBP') => {
  const entered = <T,>(value: T) => ({ value, source: { kind: 'entered' as const } })
  const policy = { id: 'fixture-only', version: '1' }
  const issuer = { organizationId: summaryClient.organizationId, teamId: summaryClient.teamId,
    issuerId: nativeSummaryId(5), configurationVersion: 1 }
  return FinanceNativeDocumentSchema.parse({ id, kind: 'invoice',
    authority: { issuer, ledger: { kind: 'native', organizationId: summaryClient.organizationId,
      teamId: summaryClient.teamId, ledgerId: summaryPoint.ledgerId } },
    issuerConfiguration: { schemaVersion: 1, reference: issuer,
      business: { legalName: 'Synthetic reader issuer', registrations: [], taxRegistrations: [] },
      issuingCountryCode: 'GB', defaultCurrencyCode: currency, ruleset: policy, retentionPolicy: policy },
    economicDebtor: summaryClient, seriesId: nativeSummaryId(6), seriesNumber: '1', number: 'TEST/1',
    issueDate: '2026-11-01', content: { schemaVersion: 1,
      billTo: { role: 'person', reference: summaryClient, commercial: { legalName: entered('Saved commercial name') } },
      payer: null, deliveryContact: null, serviceLocation: null, issuerIntent: {}, currency: entered(currency),
      issueDate: entered('2026-11-01'), dueDate: entered('2026-11-07'), terms: null, evidence: [],
      lines: [{ lineId: 'line-1', description: entered('Synthetic service'), quantity: entered('1'),
        unitPrice: entered('120'), discountPercent: entered('0'), tax: entered({ mode: 'none' }) }] },
    calculation: { policyVersion: 'finance-line-half-up-v1', currencyCatalogueVersion: 'finance-currencies-v1',
      currency, precision: currency === 'JPY' ? 0 : currency === 'KWD' ? 3 : 2,
      lines: [{ lineId: 'line-1', netAmount: '120', taxComponents: [], grossAmount: '120' }],
      netAmount: '120', taxAmount: '0', grossAmount: '120' },
    policies: { ruleset: policy, tax: policy, rounding: policy, numbering: policy,
      correction: policy, retention: policy },
    evidenceHash: 'a'.repeat(64), operationId: nativeSummaryId(7),
    association: { id: nativeSummaryId(8), documentId: id, revision: 1, client: summaryClient,
      reason: 'Synthetic reviewed association', operationId: nativeSummaryId(7) },
    sourceDraftId: nativeSummaryId(9), sourceDraftRevision: 1 })
}
export const summaryBalance = (id = nativeSummaryId(10), currency: FinanceCurrency = 'GBP',
  outstanding = '90', paid = '20', credits = '10', gross = '120') => FinanceNativeInvoiceBalanceSchema.parse({
    invoiceId: id, throughSequence: summaryPoint.throughSequence, gross: { currency, amount: gross },
    activePayments: { currency, amount: paid }, activeCredits: { currency, amount: credits },
    outstanding: { currency, amount: outstanding }, basis: 'complete_native_ledger' })
export const summaryInventory = (documents = [summaryDocument()]) => ({
  page: { documents, nextAfterId: null, coverage: 'exhausted', throughSequence: summaryPoint.throughSequence },
  snapshot: { ...summaryPoint }, sourceIdentity: 'b'.repeat(64), filter: null,
  labels: 'historical_document_evidence', coverage: summaryCoverage(), nextCursor: null })
export const summarySchedule = (disputes: 'complete' | 'unavailable' = 'unavailable'): FinanceScheduleOutput => {
  const document = summaryDocument()
  const money = (amount: string) => ({ currency: 'GBP' as const, amount })
  const partition = { disputed: money('0'), overdue: money('90'), datedOutside: money('0'), unplaced: money('0'),
    unresolved: money('0'), buckets: [{ bucketId: 'next-month', amount: money('0') }] }
  const coverage = (state: 'complete' | 'unavailable' = 'complete') => ({ state,
    knownThrough: summaryPoint.knownThrough, effectiveThrough: summaryPoint.effectiveThrough,
    committedSequence: summaryPoint.throughSequence, eventIds: [] })
  return { organizationId: summaryPoint.organizationId, teamId: summaryPoint.teamId, target: 'contractual_receivables',
    state: disputes === 'complete' ? 'complete' : 'partial', policyVersion: 'contractual-calendar-v1',
    correctionVersion: 'linked-credit-active-allocation-v1', disputeVersion: 'gross-dispute-minus-active-splits-v1',
    currencyCatalogueVersion: 'finance-currencies-v1', scheduleAsOfInstant: summaryPoint.knownThrough,
    businessDate: '2026-11-08', calendar: { timeZone: 'UTC', tzdbVersion: 'synthetic-read-only',
      ruleVersion: 'iso8601-calendar-v1' },
    population: { basis: 'caller_authorised', manifestId: 'synthetic-read-only', version: 1,
      scope: 'selected_team_accessible', coverage: 'complete', documentIds: [document.id],
      sourceIds: ['native-source'], clientFilter: null },
    buckets: [{ id: 'next-month', start: '2026-11-09', end: '2026-12-08' }],
    sources: [{ sourceId: 'native-source', generation: 'native-read-only', authority: document.authority,
      originCommittedSequence: summaryPoint.throughSequence, components: { principal: coverage(), payment: coverage(),
        credit: coverage(), dispute: { ...coverage(disputes), eventIds: disputes === 'complete'
          ? ['native-dispute-prefix:' + 'd'.repeat(64) + ':' + document.id] : [] }, association: coverage() } }],
    inputDigest: 'sha256:' + 'c'.repeat(64), scenario: null,
    contributions: [{ document: { documentId: document.id, sourceDocumentId: document.id,
      canonicalDocumentId: document.id,
      authority: document.authority, sourceId: 'native-source', generation: 'native-read-only' },
      principalVersion: 1, sourceDocumentVersion: document.evidenceHash, selectedEventIds: [], currency: 'GBP',
      contractualDueDate: '2026-11-07', scheduleDate: '2026-11-07', dateStatus: 'overdue',
      state: disputes === 'complete' ? 'exact' : 'incomplete',
      outstanding: disputes === 'complete' ? money('90') : null, partition: disputes === 'complete' ? partition : null }],
    exclusions: [], reconciliation: disputes === 'complete'
      ? { state: 'exact', currencies: [{ ...partition, currency: 'GBP', outstanding: money('90'), reconciles: true }] }
      : { state: 'incomplete', currencies: null }, freshness: disputes === 'complete' ? 'complete' : 'partial' }
}

export const summaryRecordedDocument = (document = summaryDocument()) => {
  const event = { ledgerId: summaryPoint.ledgerId, sequence: '1', operationId: document.operationId,
    kind: 'invoice.issue', entityId: document.id, knownAt: '2026-11-01T12:00:00.000Z',
    effectiveAt: '2026-11-01T12:00:00.000Z' }
  return { value: document, event, associationEvent: event, dueDate: '2026-11-07' }
}
export const summaryBalanceRead = () => ({ document: summaryRecordedDocument(), balance: summaryBalance(),
  allocations: [], coverage: summaryCoverage() })
export const summaryContext = (ledger = true) => ({ contractVersion: 1, organizationId: summaryClient.organizationId,
  teamId: summaryClient.teamId, ledger: ledger ? { id: summaryPoint.ledgerId } : null,
  admittedActions: ['finance_issuer', 'finance_invoice', 'finance_credit', 'finance_settlement', 'finance_forecast']
    .map(resourceType => ({ resourceType, action: 'view' })), effects: 'unavailable', customerAvailability: 'not_asserted' })

export const summaryDisputePrefix = () => ({ coverage: { protocol: 'native-disputes-v1', ...summaryPoint,
  state: 'complete', scope: 'recorded_native_only', origin: 'native_ledger_genesis',
  externalDisputes: 'not_assessed', unrecordedDisputes: 'not_assessed', commitment: 'd'.repeat(64) },
  invoiceIds: [nativeSummaryId(10)], history: [], invoices: [{ invoiceId: nativeSummaryId(10),
    invoiceEvidenceHash: 'a'.repeat(64), disputedGross: { currency: 'GBP', amount: '0' }, activeDisputeIds: [] }] })
