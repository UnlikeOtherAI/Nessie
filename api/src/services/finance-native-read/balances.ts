import { FinanceNativeInvoiceBalanceSchema, FinanceNativeSourceCapacitySchema,
  type FinanceMoney, type FinanceNativeAllocationSource } from '@nessie/schemas'
import { calculateFinanceBalance, calculateFinanceSourceAvailability, financeMoneyFromMinorUnits,
  financeMoneyToMinorUnits } from '../finance-money/index.js'
import { loadDocument, stored } from './documents.js'
import { loadAllocations, loadRefunds, loadSettlement, type RecordedAllocation } from './settlements.js'
import { nativeReadCoverage, type FinanceNativeReadPoint } from './boundary.js'
import type { ReadDb } from './snapshot.js'

const total = (original: FinanceMoney, items: FinanceMoney[]) => financeMoneyFromMinorUnits(original.currency,
  items.reduce((sum, value) => sum + financeMoneyToMinorUnits(value), 0n))
export const activeNativeAllocations = (items: RecordedAllocation[]) => items.filter(item => item.reversal === null)
/** Exact only for committed native recorded effects. Credit issuance and refunds do not pay an invoice. */
export async function readInvoiceBalance(tx: ReadDb, point: FinanceNativeReadPoint, invoiceId: string) {
  const document = await loadDocument(tx, point, 'invoice', invoiceId)
  const allocations = await loadAllocations(tx, point, { invoiceIds: [invoiceId] })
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
/** Economic anchors come from immutable source evidence, independent of any reviewed display association. */
export async function readSourceCapacity(tx: ReadDb, point: FinanceNativeReadPoint,
  source: FinanceNativeAllocationSource) {
  const record = source.kind === 'credit' ? await loadDocument(tx, point, 'credit', source.creditId)
    : await loadSettlement(tx, point, source.settlementId)
  const original = 'calculation' in record.value ? {
    currency: record.value.calculation.currency, amount: record.value.calculation.grossAmount,
  } : record.value.money
  const allocations = await loadAllocations(tx, point, { source })
  const refunds = await loadRefunds(tx, point, source)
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
