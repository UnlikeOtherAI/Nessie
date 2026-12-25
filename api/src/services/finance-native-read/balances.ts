import { FinanceNativeInvoiceBalanceSchema, FinanceNativeSourceCapacitySchema,
  type FinanceMoney, type FinanceNativeAllocationSource } from '@nessie/schemas'
import { calculateFinanceBalance, calculateFinanceSourceAvailability, financeMoneyFromMinorUnits,
  financeMoneyToMinorUnits } from '../finance-money/index.js'
import { loadDocument, loadDocuments, stored, type RecordedDocument } from './documents.js'
import { loadAllocations, loadRefunds, loadRefundsBySources, loadSettlement, loadSettlementsByIds,
  type RecordedAllocation } from './settlements.js'
import { nativeReadCoverage, refuseRead, type FinanceNativeReadPoint } from './boundary.js'
import type { ReadDb } from './snapshot.js'

const total = (original: FinanceMoney, items: FinanceMoney[]) => financeMoneyFromMinorUnits(original.currency,
  items.reduce((sum, value) => sum + financeMoneyToMinorUnits(value), 0n))
export const activeNativeAllocations = (items: RecordedAllocation[]) => items.filter(item => item.reversal === null)

function buildInvoiceBalance(
  point: FinanceNativeReadPoint,
  document: RecordedDocument,
  allocations: RecordedAllocation[],
) {
  const invoiceId = document.value.id
  const active = activeNativeAllocations(allocations)
  const payments = active.filter(item => item.value.source.kind === 'settlement').map(item => item.value.money)
  const credits = active.filter(item => item.value.source.kind === 'credit').map(item => item.value.money)
  const gross = { currency: document.value.calculation.currency, amount: document.value.calculation.grossAmount }
  const outstanding = calculateFinanceBalance({ issued: gross, allocatedPayments: payments, allocatedCredits: credits })
  const balance = stored(FinanceNativeInvoiceBalanceSchema, { invoiceId, throughSequence: point.throughSequence,
    gross, activePayments: total(gross, payments), activeCredits: total(gross, credits), outstanding,
    basis: 'complete_native_ledger' })
  return { document, balance, allocations, coverage: nativeReadCoverage(point) }
}

/** Exact only for committed native recorded effects. Credit issuance and refunds do not pay an invoice. */
export async function readInvoiceBalance(tx: ReadDb, point: FinanceNativeReadPoint, invoiceId: string) {
  const [document, allocations] = await Promise.all([
    loadDocument(tx, point, 'invoice', invoiceId),
    loadAllocations(tx, point, { invoiceIds: [invoiceId] }),
  ])
  return buildInvoiceBalance(point, document, allocations)
}

/** Batch invoice balance read at one pinned snapshot in two SQL queries total. */
export async function readInvoiceBalances(tx: ReadDb, point: FinanceNativeReadPoint, invoiceIds: string[]) {
  const uniqueIds = [...new Set(invoiceIds)]
  const [documents, allocations] = await Promise.all([
    loadDocuments(tx, point, { kind: 'invoice', ids: uniqueIds, limit: uniqueIds.length }),
    loadAllocations(tx, point, { invoiceIds: uniqueIds }),
  ])
  const docsById = new Map(documents.map(doc => [doc.value.id, doc]))
  const allocsByInvoice = new Map<string, RecordedAllocation[]>()
  for (const allocation of allocations) {
    const list = allocsByInvoice.get(allocation.value.invoiceId) ?? []
    list.push(allocation)
    allocsByInvoice.set(allocation.value.invoiceId, list)
  }
  return {
    items: invoiceIds.map(id => {
      const document = docsById.get(id)
      if (!document) return refuseRead('not_found')
      return buildInvoiceBalance(point, document, allocsByInvoice.get(id) ?? [])
    }),
  }
}

const sourceKey = (source: FinanceNativeAllocationSource) =>
  source.kind === 'credit' ? `credit:${source.creditId}` : `settlement:${source.settlementId}`

function buildSourceCapacity(
  point: FinanceNativeReadPoint,
  source: FinanceNativeAllocationSource,
  record: Awaited<ReturnType<typeof loadDocument>> | Awaited<ReturnType<typeof loadSettlement>>,
  allocations: RecordedAllocation[],
  refunds: Awaited<ReturnType<typeof loadRefunds>>,
) {
  const original = 'calculation' in record.value ? {
    currency: record.value.calculation.currency, amount: record.value.calculation.grossAmount,
  } : record.value.money
  const active = activeNativeAllocations(allocations).map(item => item.value.money)
  const recordedRefunds = refunds.map(item => item.value.money)
  const available = calculateFinanceSourceAvailability({ source: original,
    allocations: active, refunds: recordedRefunds })
  const capacity = stored(FinanceNativeSourceCapacitySchema, { source, throughSequence: point.throughSequence,
    original, activeAllocated: total(original, active), recordedRefunds: total(original, recordedRefunds), available })
  return { record, capacity, allocations, refunds, coverage: nativeReadCoverage(point),
    compatibility: { authority: record.value.authority, economicDebtor: record.value.economicDebtor,
      currency: original.currency, basis: 'immutable_economic_anchors' as const } }
}

/** Economic anchors come from immutable source evidence, independent of any reviewed display association. */
export async function readSourceCapacity(tx: ReadDb, point: FinanceNativeReadPoint,
  source: FinanceNativeAllocationSource) {
  const [record, allocations, refunds] = await Promise.all([
    source.kind === 'credit' ? loadDocument(tx, point, 'credit', source.creditId)
      : loadSettlement(tx, point, source.settlementId),
    loadAllocations(tx, point, { source }),
    loadRefunds(tx, point, source),
  ])
  return buildSourceCapacity(point, source, record, allocations, refunds)
}

/** Batch source capacity read at one pinned snapshot in at most four SQL queries total. */
export async function readSourceCapacities(tx: ReadDb, point: FinanceNativeReadPoint,
  sources: FinanceNativeAllocationSource[]) {
  const creditIds = [...new Set(sources.filter(s => s.kind === 'credit').map(s => s.creditId))]
  const settlementIds = [...new Set(sources.filter(s => s.kind === 'settlement').map(s => s.settlementId))]
  const [credits, settlements, allocations, refunds] = await Promise.all([
    creditIds.length
      ? loadDocuments(tx, point, { kind: 'credit', ids: creditIds, limit: creditIds.length })
      : Promise.resolve([]),
    settlementIds.length ? loadSettlementsByIds(tx, point, settlementIds) : Promise.resolve([]),
    loadAllocations(tx, point, { sources }),
    loadRefundsBySources(tx, point, sources),
  ])
  type CapacityRecord = Awaited<ReturnType<typeof loadDocument>> | Awaited<ReturnType<typeof loadSettlement>>
  const records = new Map<string, CapacityRecord>()
  for (const credit of credits) records.set(`credit:${credit.value.id}`, credit)
  for (const settlement of settlements) records.set(`settlement:${settlement.value.id}`, settlement)
  const allocsBySource = new Map<string, RecordedAllocation[]>()
  for (const allocation of allocations) {
    const key = sourceKey(allocation.value.source)
    const list = allocsBySource.get(key) ?? []
    list.push(allocation)
    allocsBySource.set(key, list)
  }
  const refundsBySource = new Map<string, Awaited<ReturnType<typeof loadRefunds>>>()
  for (const refund of refunds) {
    const key = sourceKey(refund.value.source)
    const list = refundsBySource.get(key) ?? []
    list.push(refund)
    refundsBySource.set(key, list)
  }
  return {
    items: sources.map(source => {
      const key = sourceKey(source)
      const record = records.get(key)
      if (!record) return refuseRead('not_found')
      return buildSourceCapacity(point, source, record, allocsBySource.get(key) ?? [], refundsBySource.get(key) ?? [])
    }),
  }
}
