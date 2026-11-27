import { FinanceNativeDocumentSchema, FinanceNativeSettlementSchema, type FinanceNativeReceipt,
  type FinanceNativeAllocation, type FinanceNativeAllocationReversal, type FinanceNativeRefund,
  type FinanceNativeEvent, type FinanceNativeAllocationSource, type FinanceNativeSettlement, type FinanceClientRef } from '@nessie/schemas'
import { FinanceNativeTransportDocumentsSchema } from '@nessie/schemas/finance-native-transport'
import type { FinanceNativeSettlementAdapter, SettlementPoint } from '../../src/facades/finance-native-settlements/contracts'
import { SettlementRefusal, attemptResultId, settlementInputCommitment, type SettlementAttempt } from '../../src/facades/finance-native-settlements/attempts'
import { makeMe } from '../live-entitlements/data'

/** Synthetic reader/transport data only. No legal rule, current authority or live effect is proved by this fixture. */
export const SID = (n: number) => '12000000-0000-4000-8000-' + String(n).padStart(12, '0')
const entered = <T,>(value: T) => ({ value, source: { kind: 'entered' as const } })
const money = (amount: string) => ({ amount, currency: 'GBP' })
const units = (amount: string) => {
  const [whole, fraction = ''] = amount.split('.')
  return BigInt(whole + fraction.padEnd(2, '0'))
}
const decimal = (value: bigint) => (value / 100n).toString() + '.' + (value % 100n).toString().padStart(2, '0')
export const makeSettlementFixture = (mode = 'ready') => {
  const me = makeMe('member'); me.user.superAdmin = true
  const issuer = { organizationId: me.context.organizationId, teamId: me.context.teamId,
    issuerId: SID(2), configurationVersion: 1 }
  const ledgerId = SID(1)
  const debtor = { provider: 'deepcrm' as const, organizationId: issuer.organizationId, teamId: issuer.teamId,
    authorityBindingId: SID(3), nativeObjectId: 'business', nativeRecordId: 'synthetic-debtor' }
  const authority = { issuer, ledger: { kind: 'native' as const, organizationId: issuer.organizationId,
    teamId: issuer.teamId, ledgerId } }
  const event = (kind: FinanceNativeEvent['kind'], entityId: string, sequence = '10'): FinanceNativeEvent => ({
    ledgerId, kind, entityId, sequence, operationId: SID(100 + Number(sequence)),
    knownAt: new Date(Date.UTC(2026, 10, 8, 12, Number(sequence) - 10)).toISOString(), effectiveAt: '2026-11-01T00:00:00.000Z' })
  const configuration = { schemaVersion: 1, reference: issuer, business: { legalName: 'Synthetic issuer',
    registrations: [], taxRegistrations: [] }, issuingCountryCode: 'GB', defaultCurrencyCode: 'GBP',
  ruleset: null, retentionPolicy: null }
  const content = { schemaVersion: 1, billTo: { role: 'business', reference: debtor,
    commercial: { legalName: entered('Synthetic original debtor') } }, payer: null, deliveryContact: null,
  serviceLocation: null, issuerIntent: {}, currency: entered('GBP'), issueDate: entered('2026-11-01'),
  dueDate: entered('2026-11-30'), terms: null, evidence: [], lines: [{ lineId: 'line-1',
    description: entered('Synthetic service'), quantity: entered('1'), unitPrice: entered('120.00'),
    discountPercent: entered('0'), tax: entered({ mode: 'none' }) }] }
  const policy = { id: 'synthetic-only', version: 'fixture-1' }
  const invoice = FinanceNativeDocumentSchema.parse({ kind: 'invoice', id: SID(4), authority,
    issuerConfiguration: configuration, economicDebtor: debtor, seriesId: SID(5), seriesNumber: '1',
    number: 'SYNTHETIC/1', issueDate: '2026-11-01', content, calculation: {
      policyVersion: 'finance-line-half-up-v1', currencyCatalogueVersion: 'finance-currencies-v1',
      currency: 'GBP', precision: 2, netAmount: '120.00', taxAmount: '0.00', grossAmount: '120.00',
      lines: [{ lineId: 'line-1', netAmount: '120.00', grossAmount: '120.00', taxComponents: [] }] },
    policies: { ruleset: policy, tax: policy, rounding: policy, numbering: policy,
      correction: policy, retention: policy },
    evidenceHash: 'a'.repeat(64), operationId: SID(110), association: { id: SID(6), documentId: SID(4),
      revision: 1, client: debtor, reason: 'Synthetic association', operationId: SID(110) },
    sourceDraftId: SID(7), sourceDraftRevision: 1 })
  const credit = FinanceNativeDocumentSchema.parse({ ...Object.fromEntries(Object.entries(invoice)
    .filter(([key]) => !['sourceDraftId', 'sourceDraftRevision'].includes(key))),
  id: SID(8), kind: 'credit', number: 'SYNTHETIC/C1', originalInvoiceId: invoice.id, reason: 'Synthetic correction',
  association: { ...invoice.association, documentId: SID(8) } })
  const settlement = FinanceNativeSettlementSchema.parse({ id: SID(9), authority, economicDebtor: debtor,
    payer: { reference: null, description: 'Synthetic third-party payer' }, money: money('150.00'),
    receivedDate: '2026-11-01', evidence: { kind: 'manual', sourceKey: SID(10),
      reference: 'Synthetic receipt evidence', attachmentId: null }, operationId: SID(110) })
  const state = { mode, sequence: 10, calls: [] as Array<{ action: string; input: unknown }>,
    allocations: [] as Array<{ value: FinanceNativeAllocation; event: FinanceNativeEvent;
      reversal: { value: FinanceNativeAllocationReversal; event: FinanceNativeEvent } | null }>,
    refunds: [] as Array<{ value: FinanceNativeRefund; event: FinanceNativeEvent }>,
    settlements: [settlement] as FinanceNativeSettlement[], receipts: new Map<string, FinanceNativeReceipt>() }
  const settlementEvent = (value: FinanceNativeSettlement) => {
    const receipt = [...state.receipts.values()].find(item => item.resultId === value.id)
    return event('settlement.record', value.id, receipt?.sequence)
  }
  const point = (snapshot: { throughSequence?: string; knownThrough?: string; effectiveThrough?: string })
    : SettlementPoint => ({
    ledgerId, organizationId: issuer.organizationId, teamId: issuer.teamId,
    throughSequence: snapshot.throughSequence ?? String(state.sequence),
    knownThrough: snapshot.knownThrough ?? '2026-11-08T13:00:00.000Z',
    effectiveThrough: snapshot.effectiveThrough ?? '2026-11-08T13:00:00.000Z' })
  const coverage = (p: SettlementPoint) => ({ basis: 'native_recorded_only', point: p,
    externalBooks: 'not_assessed', disputes: 'unavailable', principal: 'complete', payments: 'complete',
    credits: 'complete', associations: 'complete', refunds: 'complete' })
  const included = (e: FinanceNativeEvent, p: SettlementPoint) => BigInt(e.sequence) <= BigInt(p.throughSequence)
    && e.knownAt <= p.knownThrough && e.effectiveAt <= p.effectiveThrough
  const same = (a: FinanceNativeAllocationSource, b: FinanceNativeAllocationSource) =>
    JSON.stringify(a) === JSON.stringify(b)
  const admit = () => { if (state.mode === 'denied') throw new SettlementRefusal('authority') }
  const commit = async (attempt: SettlementAttempt) => {
    state.calls.push({ action: attempt.action, input: structuredClone(attempt.command) }); admit()
    const old = state.receipts.get(attempt.command.key)
    if (old) return { receipt: old, replayed: true }
    if (state.mode === 'unknownBefore') throw new Error('Synthetic uncertain pre-commit failure')
    if (state.mode === 'conflict') throw new SettlementRefusal('conflict')
    if (attempt.action === 'settlement.record'
      && state.settlements.some(row => row.evidence.sourceKey === attempt.command.evidence.sourceKey))
      throw new SettlementRefusal('source')
    if (attempt.action === 'refund.record'
      && state.refunds.some(row => row.value.evidence.sourceKey === attempt.command.evidence.sourceKey))
      throw new SettlementRefusal('source')
    const id = attemptResultId(attempt), sequence = String(++state.sequence)
    const date = 'receivedDate' in attempt.command ? attempt.command.receivedDate
      : 'refundedDate' in attempt.command ? attempt.command.refundedDate : attempt.command.effectiveDate
    const e = { ...event(attempt.action, id, sequence), effectiveAt: date + 'T00:00:00.000Z' }
    const receipt: FinanceNativeReceipt = { id: e.operationId, ledgerId, key: attempt.command.key, contractVersion: 1,
      action: attempt.action, inputHash: await settlementInputCommitment(attempt), resultId: id,
      actor: { humanSubject: 'synthetic-reader', agentId: null }, outcome: 'committed',
      sequence, knownAt: e.knownAt, effectiveAt: e.effectiveAt }
    if (attempt.action === 'settlement.record') { const c = attempt.command
      state.settlements.push({ id, authority, economicDebtor: c.debtor, payer: c.payer, money: c.money,
        evidence: c.evidence, receivedDate: c.receivedDate, operationId: e.operationId }) }
    else if (attempt.action === 'allocation.create') { const c = attempt.command
      state.allocations.push({ value: { id, ledgerId, source: c.source, invoiceId: c.invoiceId, money: c.money,
        disputedAmount: c.disputedAmount, effectiveDate: c.effectiveDate, operationId: e.operationId },
      event: e, reversal: null }) }
    else if (attempt.action === 'allocation.reverse') { const c = attempt.command
      const original = state.allocations.find(row => row.value.id === c.allocationId)
      if (!original || original.reversal) throw new SettlementRefusal('conflict')
      original.reversal = { value: { id, allocationId: c.allocationId, reason: c.reason,
        effectiveDate: c.effectiveDate, operationId: e.operationId }, event: e } }
    else { const c = attempt.command
      state.refunds.push({ value: { id, ledgerId, source: c.source, money: c.money,
        refundedDate: c.refundedDate, evidence: c.evidence, operationId: e.operationId }, event: e }) }
    state.receipts.set(attempt.command.key, receipt)
    if (state.mode === 'lost') throw new Error('Synthetic committed response loss')
    return { receipt, replayed: false }
  }
  const adapter: FinanceNativeSettlementAdapter = {
    context: async () => { admit(); return { organizationId: issuer.organizationId,
      teamId: state.mode === 'foreign' ? SID(99) : issuer.teamId, ledgerId, issuer, effects: state.mode === 'effectsUnavailable' ? 'unavailable' : 'admitted',
      actions: state.mode === 'readOnly' ? [] : ['settlement.record', 'allocation.create', 'allocation.reverse', 'refund.record'] } },
    listSettlements: async query => { admit(); return { settlements: state.mode === 'empty' ? []
      : state.settlements.filter(row => !query.filter
        || row.economicDebtor.nativeRecordId === query.filter.client.nativeRecordId)
        .map(value => ({ value, event: settlementEvent(value) })),
    nextCursor: null, pageCoverage: 'exhausted', snapshot: point(query.snapshot),
    sourceIdentity: 'a'.repeat(64), filter: query.filter, coverage: { basis: 'native_recorded_only',
      point: point(query.snapshot), settlements: 'complete', externalBooks: 'not_assessed' },
    evidenceMeaning: 'recorded_observation', bankExecution: 'not_performed' } },
    getSettlement: async query => {
      admit(); const value = state.settlements.find(row => row.id === query.settlementId)
      if (!value) throw new Error('Synthetic missing receipt')
      const p = point(query.snapshot)
      return { settlement: { value, event: settlementEvent(value) }, snapshot: p,
        coverage: { basis: 'native_recorded_only', point: p, settlements: 'complete', externalBooks: 'not_assessed' },
        evidenceMeaning: 'recorded_observation', bankExecution: 'not_performed' }
    },
    getSourceCapacity: async query => {
      admit(); if (state.mode === 'source') throw new Error('Synthetic source refusal')
      const p = point(query.snapshot), source = query.source
      const value = source.kind === 'credit' ? credit : state.settlements.find(row => row.id === source.settlementId)!
      const allocations = state.allocations.filter(row => same(row.value.source, source) && included(row.event, p))
        .map(row => ({ ...row, reversal: row.reversal && included(row.reversal.event, p) ? row.reversal : null }))
      const refunds = state.refunds.filter(row => same(row.value.source, source) && included(row.event, p))
      const original = 'money' in value ? value.money : money(value.calculation.grossAmount)
      const allocated = allocations.filter(row => !row.reversal)
        .reduce((sum, row) => sum + units(row.value.money.amount), 0n)
      const refunded = refunds.reduce((sum, row) => sum + units(row.value.money.amount), 0n)
      return { record: { value, event: 'money' in value ? settlementEvent(value) : event('credit.issue', value.id),
        ...(source.kind === 'credit' ? { associationEvent: event('credit.issue', value.id), dueDate: '2026-11-30' } : {}) },
      capacity: { source, throughSequence: p.throughSequence, original, activeAllocated: money(decimal(allocated)),
        recordedRefunds: money(decimal(refunded)),
        available: money(decimal(units(original.amount) - allocated - refunded)) },
      allocations, refunds, coverage: coverage(p), compatibility: { authority, economicDebtor: debtor,
        currency: 'GBP', basis: 'immutable_economic_anchors' } }
    },
    getInvoiceBalance: async query => { admit(); const p = point(query.snapshot)
      const allocations = state.allocations.filter(row => row.value.invoiceId === query.invoiceId
        && included(row.event, p))
        .map(row => ({ ...row, reversal: row.reversal && included(row.reversal.event, p) ? row.reversal : null }))
      const total = (kind: 'credit' | 'settlement') => allocations.filter(row => !row.reversal && row.value.source.kind === kind)
        .reduce((sum, row) => sum + units(row.value.money.amount), 0n)
      return { document: { value: invoice, event: event('invoice.issue', invoice.id),
        associationEvent: event('invoice.issue', invoice.id), dueDate: '2026-11-30' },
      balance: { invoiceId: invoice.id, throughSequence: p.throughSequence, gross: money('120.00'),
        activePayments: money(decimal(total('settlement'))), activeCredits: money(decimal(total('credit'))),
        outstanding: money(decimal(12000n - total('settlement') - total('credit'))), basis: 'complete_native_ledger' },
      allocations, coverage: coverage(p) } },
    listDocuments: async query => { admit(); const p = point(query.snapshot)
      return FinanceNativeTransportDocumentsSchema.parse({ page: {
        documents: [query.kind === 'credit' ? credit : invoice], nextAfterId: null,
        throughSequence: p.throughSequence, coverage: 'exhausted' },
      snapshot: p, sourceIdentity: 'a'.repeat(64), filter: query.filter,
      labels: 'historical_document_evidence', coverage: coverage(p), nextCursor: null }) },
    reviewFinanceNativeSettlement: async command => {
      admit()
      const party = (reference: FinanceClientRef) => ({ reference, role: 'business' as const,
        authorityVersion: 'synthetic-authority-1', catalogSchemaVersion: 'synthetic-catalog-1',
        schemaVersion: 'synthetic-schema-1', recordVersion: 'synthetic-record-1' })
      return { debtor: party(command.debtor), payer: command.payer.reference ? party(command.payer.reference) : null,
        attachment: null }
    },
    recordFinanceNativeSettlement: command => commit({ action: 'settlement.record', command }),
    allocateFinanceNativeSource: command => commit({ action: 'allocation.create', command }),
    reverseFinanceNativeAllocation: command => commit({ action: 'allocation.reverse', command }),
    recordFinanceNativeRefund: command => commit({ action: 'refund.record', command }),
    recoverFinanceNativeOperation: async query => { state.calls.push({ action: 'recover', input: query }); admit()
      return { receipt: state.receipts.get(query.key) ?? null, customerAvailability: 'not_asserted' } },
  }
  return { adapter, state, me, debtor, issuer, ledgerId, invoice, credit, settlement }
}
