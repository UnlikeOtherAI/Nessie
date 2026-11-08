import { ApiClientError } from '@nessie/client-core'
import { FinanceNativeDocumentSchema, type FinanceNativeDocument } from '@nessie/schemas'
import type { FinanceNativeDocumentsReader, NativeDocumentKind, NativeDocumentPoint } from
  '../../src/facades/finance-native-documents/contracts'
import { sameNativeClient } from '../../src/facades/finance-native-documents/model'
import { makeMe } from '../live-entitlements/data'

export const nativeDocumentId = '20000000-0000-4000-8000-000000000001'
export const nativeCreditId = '20000000-0000-4000-8000-000000000002'
export const nativeLedgerId = '30000000-0000-4000-8000-000000000001'
const operationId = '40000000-0000-4000-8000-000000000001'
const entered = <T,>(value: T) => ({ value, source: { kind: 'entered' as const } })
/** Synthetic reader payloads only; no writer, legal acceptance, credentials or financial effects. */
export const makeNativeDocumentsFixture = (mode = 'ready', kind: NativeDocumentKind = 'invoice') => {
  const me = makeMe('member'); me.user.superAdmin = mode !== 'pilotOff'
  const reference = { provider: 'deepcrm' as const, organizationId: me.context.organizationId,
    teamId: me.context.teamId!, authorityBindingId: nativeLedgerId, nativeObjectId: 'company', nativeRecordId: 'historic-1' }
  const point: NativeDocumentPoint = { ledgerId: nativeLedgerId, organizationId: reference.organizationId,
    teamId: reference.teamId, throughSequence: '10', knownThrough: '2026-11-08T12:00:00.000Z',
    effectiveThrough: '2026-11-08T12:00:00.000Z' }
  const issuer = { organizationId: reference.organizationId, teamId: reference.teamId,
    issuerId: nativeLedgerId, configurationVersion: 1 }
  const policy = { id: 'synthetic-only', version: '1' }
  const makeDocument = (documentKind: NativeDocumentKind): FinanceNativeDocument => FinanceNativeDocumentSchema.parse({
    id: documentKind === 'invoice' ? nativeDocumentId : nativeCreditId, kind: documentKind,
    authority: { issuer, ledger: { kind: 'native', organizationId: reference.organizationId,
      teamId: reference.teamId, ledgerId: nativeLedgerId } },
    issuerConfiguration: { schemaVersion: 1, reference: issuer, business: { legalName: 'Synthetic studio Ltd',
      postalAddress: { lines: ['1 Example Road'], locality: 'London', countryCode: 'GB' },
      registrations: [], taxRegistrations: [] }, issuingCountryCode: 'GB', defaultCurrencyCode: 'GBP',
    ruleset: policy, retentionPolicy: policy }, economicDebtor: reference,
    seriesId: nativeLedgerId, seriesNumber: '1', number: documentKind === 'invoice' ? 'I/0001' : 'C/0001',
    issueDate: '2026-11-01', content: { schemaVersion: 1,
      billTo: { role: 'business', reference, commercial: { legalName: entered('Historical customer Ltd'),
        address: { lines: [entered('2 Historical Street')], countryCode: entered('GB') } } },
      payer: { role: 'business', reference: { ...reference, nativeRecordId: 'third-party' },
        commercial: { legalName: entered('Document payer Ltd') } }, deliveryContact: null, serviceLocation: null,
      issuerIntent: {}, currency: entered('GBP'), issueDate: entered('2026-11-01'), dueDate: entered('2026-11-30'),
      terms: entered('Retained terms'), evidence: [], lines: [{ lineId: 'line-1', description: entered('Retained consulting'),
        quantity: entered('1'), unitPrice: entered('100.00'), discountPercent: entered('0'),
        tax: entered({ mode: 'exclusive', components: [{ componentId: 'tax', ratePercent: '20' }] }) }] },
    calculation: { policyVersion: 'finance-line-half-up-v1', currencyCatalogueVersion: 'finance-currencies-v1',
      currency: 'GBP', precision: 2, netAmount: '100.00', taxAmount: '20.00', grossAmount: '120.00',
      lines: [{ lineId: 'line-1', netAmount: '100.00', grossAmount: '120.00',
        taxComponents: [{ componentId: 'tax', amount: '20.00' }] }] },
    policies: { ruleset: policy, tax: policy, rounding: policy, numbering: policy,
      correction: policy, retention: policy },
    evidenceHash: 'a'.repeat(64),
    operationId: documentKind === 'invoice' ? operationId : '40000000-0000-4000-8000-000000000002',
    association: { id: nativeLedgerId, documentId: documentKind === 'invoice' ? nativeDocumentId : nativeCreditId,
      revision: mode === 'remapped' ? 2 : 1,
      client: mode === 'remapped' ? { ...reference, nativeRecordId: 'reviewed-2' } : reference,
      reason: 'Synthetic reviewed grouping',
      operationId: documentKind === 'invoice' ? operationId : '40000000-0000-4000-8000-000000000002' },
    ...(documentKind === 'invoice' ? { sourceDraftId: nativeLedgerId, sourceDraftRevision: 1 }
      : { originalInvoiceId: nativeDocumentId, reason: 'Accepted reduction for retained service' }),
  })
  const document = makeDocument(kind)
  const coverage = { basis: 'native_recorded_only' as const, point, externalBooks: 'not_assessed' as const,
    disputes: 'unavailable' as const, principal: 'complete' as const, payments: 'complete' as const,
    credits: 'complete' as const, associations: 'complete' as const, refunds: 'complete' as const }
  const event = (value: FinanceNativeDocument) => ({ ledgerId: point.ledgerId, sequence: '4', operationId: value.operationId,
    kind: value.kind === 'invoice' ? 'invoice.issue' as const : 'credit.issue' as const, entityId: value.id,
    knownAt: '2026-11-01T12:00:00.000Z', effectiveAt: '2026-11-01T12:00:00.000Z' })
  const recorded = (value: FinanceNativeDocument) => ({ value, event: event(value), associationEvent: event(value),
    dueDate: value.content.dueDate?.value ?? null })
  const detail = { document: recorded(document), coverage, labels: 'historical_document_evidence' as const }
  const money = (amount: string) => ({ currency: 'GBP' as const, amount })
  const receiptFor = (value: FinanceNativeDocument) => ({ id: value.operationId, ledgerId: point.ledgerId,
    key: value.id, contractVersion: 1 as const,
    action: event(value).kind, inputHash: 'b'.repeat(64), resultId: value.id,
    actor: { humanSubject: 'synthetic-subject', agentId: null }, outcome: 'committed' as const,
    sequence: '4', knownAt: event(value).knownAt, effectiveAt: event(value).effectiveAt })
  const receipt = receiptFor(document)
  const state = { mode, calls: [] as Array<{ method: string; input: unknown }> }
  let barrier: Promise<void> | null = null; let release: () => void = () => undefined
  const read = async (method: string, input: unknown, value: unknown) => {
    state.calls.push({ method, input: structuredClone(input) })
    if (state.mode === 'denied' || state.mode === method + 'Denied')
      throw new ApiClientError('Protected synthetic diagnostic', 'FINANCE_NATIVE_FORBIDDEN', 403)
    if (state.mode === 'unavailable') throw new Error('Private synthetic source failure')
    const result = structuredClone(value); if (barrier) await barrier
    return result
  }
  const reader: FinanceNativeDocumentsReader = {
    listDocuments: input => {
      const value = makeDocument(input.kind)
      if (input.cursor && input.cursor !== 'cGFnZTI_' + input.limit)
        throw new ApiClientError('Synthetic cursor mismatch', 'FINANCE_NATIVE_READ_INVALID_CURSOR', 400)
      const second = state.mode === 'paged' && Boolean(input.cursor)
      if (second) {
        value.id = '20000000-0000-4000-8000-000000000003'; value.number = 'I/0002'
        value.operationId = '40000000-0000-4000-8000-000000000003'
        if (value.kind === 'invoice') value.sourceDraftId = value.id
        value.association = { ...value.association, documentId: value.id, operationId: value.operationId }
      }
      const more = state.mode === 'paged' && !second
      const matches = !input.filter || sameNativeClient(input.filter.client,
        input.filter.basis === 'economic_debtor' ? value.economicDebtor : value.association.client)
      return read('inventory', input, { page: { documents: state.mode === 'empty' || !matches ? [] : [value],
        nextAfterId: more ? value.id : null, coverage: more ? 'page' : 'exhausted',
        throughSequence: point.throughSequence }, snapshot: point,
      sourceIdentity: 'c'.repeat(64), filter: input.filter, labels: 'historical_document_evidence',
      coverage, nextCursor: more ? 'cGFnZTI_' + input.limit : null })
    },
    getDocument: input => read('document', input, { ...detail,
      document: recorded(makeDocument(input.kind)), ...(state.mode === 'wrongTeam'
        ? { coverage: { ...coverage, point: { ...point, teamId: nativeCreditId } } } : {}) }),
    getInvoiceBalance: input => read('balance', input, { document: recorded(makeDocument('invoice')),
      balance: { invoiceId: nativeDocumentId, throughSequence: point.throughSequence, gross: money('120.00'),
        activePayments: money('30.00'), activeCredits: money('20.00'), outstanding: money('70.00'),
        basis: 'complete_native_ledger' }, allocations: [], coverage }),
    getSourceCapacity: input => read('capacity', input, { record: recorded(makeDocument('credit')),
      capacity: { source: { kind: 'credit', creditId: nativeCreditId }, throughSequence: point.throughSequence,
        original: money('120.00'), activeAllocated: money('20.00'), recordedRefunds: money('10.00'),
        available: money('90.00') }, allocations: [], refunds: [], coverage,
      compatibility: { authority: document.authority, economicDebtor: document.economicDebtor,
        currency: 'GBP', basis: 'immutable_economic_anchors' } }),
    getOperation: input => read('receipt', input, { receipt: state.mode === 'receiptNull' ? null
      : receiptFor(makeDocument(input.operationId === operationId ? 'invoice' : 'credit')),
      snapshot: point, absence: state.mode === 'receiptNull' ? 'no_committed_receipt_in_snapshot' : null }),
  }
  return { me, reader, state, point, reference, document, detail, receipt,
    hold: () => { barrier = new Promise(done => { release = done }) },
    release: () => { barrier = null; release() } }
}
