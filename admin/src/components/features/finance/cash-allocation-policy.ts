import type { FinanceMovement, FinanceSession } from './finance-records'
import { financeMovement, ledgerMinor } from './ledger-model'
import type { Allocation, InvoiceId } from './business-model'

export const cashAllocations = (session: FinanceSession, movementId: string): Allocation[] =>
  Object.values(session.records.business.allocations).filter(item => item.linked && item.movementId === movementId)
export const paymentAllocationId = (session: FinanceSession, screen: string): string => {
  if (['refund', 'calendar_refund'].includes(screen)) return 'office-refund-link'
  if (screen === 'calendar_invoice_payment') return 'inv014-original'
  if (['power_payment', 'calendar_power_payment', 'tag_studio_power_payment'].includes(screen)) return 'sp224-original'
  return session.records.business.selectedAllocation ?? (screen === 'supplier_payment' ? 'sp224-original' : 'inv014-original')
}

/** Refuse an invalidating mutation; only a separately confirmed allocation decision changes paid history. */
export const cashMutationBlocked = (session: FinanceSession, next: FinanceMovement): boolean => {
  const retained = financeMovement(session, next.id)
  if (retained && (retained.correctionOf || Object.values(session.records.ledger.corrections)
    .some(item => item.originalId === next.id)) && (next.deleted || next.amount !== retained.amount
      || next.currency !== retained.currency || next.accountId !== retained.accountId
    || next.date !== retained.date)) return true
  const allocations = cashAllocations(session, next.id)
  if (!allocations.length) return false
  const current = financeMovement(session, next.id), amount = ledgerMinor(next.amount, next.currency)
  return !current || Boolean(next.deleted) || next.currency !== current.currency || amount === undefined
    || Math.sign(amount) !== Math.sign(Number(current.amount))
    || Math.abs(amount) < allocations.reduce((sum, item) => sum + item.amount, 0)
}

export const allocationCashValid = (session: FinanceSession, allocation: Allocation): boolean => {
  const movement = financeMovement(session, allocation.movementId)
  if (!movement) return false
  const amount = ledgerMinor(movement.amount, movement.currency)
  const expectedSign = allocation.recordId === 'cn1082' ? 1
    : allocation.recordId === 'sp224' || allocation.kind === 'refund' ? -1 : 1
  const currency = allocation.recordId.startsWith('inv')
    ? session.records.business.invoices[allocation.recordId as InvoiceId]?.currency : 'GBP'
  return amount !== undefined && movement.currency === currency && Math.sign(amount) === expectedSign
    && Math.abs(amount) >= cashAllocations(session, movement.id).reduce((sum, item) => sum + item.amount, 0)
      + (allocation.linked ? 0 : allocation.amount)
}
