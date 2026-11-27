import type { FinanceCurrency, FinanceMoney } from '@nessie/schemas/finance-money'
import { FINANCE_NATIVE_DISPUTE_LIMITS, type FinanceNativeDisputeComponent,
  type FinanceNativeDisputeHistoryEntry } from '@nessie/schemas/finance-native-disputes'
import { financeMoneyFromMinorUnits, financeMoneyToMinorUnits } from '../finance-money/index.js'
import { refuseDispute as refuse } from './errors.js'

export type FinanceNativeDisputeInvoice = { invoiceId: string; invoiceEvidenceHash: string;
  currency: FinanceCurrency; gross: FinanceMoney; issueDate: string; issueEffectiveAt: string;
  components: FinanceNativeDisputeComponent[] }
export type FinanceNativeDisputeAllocation = { id: string; sequence: string; effectiveAt: string;
  money: FinanceMoney; disputedAmount: FinanceMoney | null;
  reversal: { sequence: string; effectiveAt: string } | null }
/** A same-day dispute can take effect only once the invoice enters receivables. */
export function financeNativeDisputeEffectiveAt(invoice: FinanceNativeDisputeInvoice, date: string): string {
  const midnight = date + 'T00:00:00.000Z'
  return midnight < invoice.issueEffectiveAt ? invoice.issueEffectiveAt : midnight
}
const componentKey = (part: Pick<FinanceNativeDisputeComponent, 'lineId' | 'kind' | 'componentId'>) =>
  JSON.stringify([part.lineId, part.kind, part.componentId])
const units = (money: FinanceMoney, currency: FinanceCurrency): bigint => {
  if (money.currency !== currency || money.amount.startsWith('-')) return refuse('invalid_history')
  return financeMoneyToMinorUnits(money)
}
type Change = { sequence: bigint; effectiveAt: string; components: Array<[string, bigint]>;
  gross: bigint; allocated: bigint; disputedAllocation: bigint; undisputedAllocation: bigint }
export type DisputeHistoryChange = {
  dispute: FinanceNativeDisputeHistoryEntry['dispute']
  recorded: Pick<FinanceNativeDisputeHistoryEntry['recorded'], 'event'>
  resolution: Pick<NonNullable<FinanceNativeDisputeHistoryEntry['resolution']>, 'value' | 'event'> | null
}
/** Replay every known/effective prefix, including backdated changes and reversals; never use Number money. */
export function evaluateFinanceNativeDisputeHistory(invoice: FinanceNativeDisputeInvoice,
  history: readonly DisputeHistoryChange[], allocations: readonly FinanceNativeDisputeAllocation[]) {
  const currency = invoice.currency, gross = units(invoice.gross, currency)
  const caps = new Map(invoice.components.map(part => [componentKey(part), units(part.money, currency)]))
  if (caps.size !== invoice.components.length || [...caps.values()].reduce((sum, value) => sum + value, 0n) !== gross)
    return refuse('invalid_history')
  const changes: Change[] = [], activeDisputeIds: string[] = [], ids = new Set<string>()
  for (const item of history) {
    const d = item.dispute, event = item.recorded.event
    if (ids.has(d.id) || d.invoiceId !== invoice.invoiceId || d.invoiceEvidenceHash !== invoice.invoiceEvidenceHash
      || d.currency !== currency || event.entityId !== d.id || event.operationId !== d.operationId
      || event.ledgerId !== d.ledgerId || event.effectiveAt.slice(0, 10) !== d.effectiveDate
      || event.effectiveAt !== financeNativeDisputeEffectiveAt(invoice, d.effectiveDate)
      || d.effectiveDate < invoice.issueDate) return refuse('invalid_history')
    ids.add(d.id)
    const components: Array<[string, bigint]> = d.components
      .map(part => [componentKey(part), units(part.money, currency)])
    if (new Set(components.map(([id]) => id)).size !== components.length
      || components.some(([id, amount]) => !caps.has(id) || amount <= 0n)) return refuse('invalid_history')
    const amount = components.reduce((sum, [, value]) => sum + value, 0n)
    const change: Change = { sequence: BigInt(event.sequence), effectiveAt: event.effectiveAt, components,
      gross: amount, allocated: 0n, disputedAllocation: 0n, undisputedAllocation: 0n }
    changes.push(change)
    const resolution = item.resolution
    if (!resolution) { activeDisputeIds.push(d.id); continue }
    const r = resolution.value, re = resolution.event
    if (r.disputeId !== d.id || r.invoiceId !== invoice.invoiceId
      || r.invoiceEvidenceHash !== invoice.invoiceEvidenceHash
      || r.ledgerId !== d.ledgerId || re.ledgerId !== d.ledgerId || re.entityId !== r.id
      || re.operationId !== r.operationId
      || re.effectiveAt !== financeNativeDisputeEffectiveAt(invoice, r.effectiveDate)
      || r.effectiveDate < d.effectiveDate || re.effectiveAt < event.effectiveAt
      || re.knownAt < event.knownAt
      || BigInt(re.sequence) <= change.sequence) return refuse('invalid_history')
    changes.push({ ...change, sequence: BigInt(re.sequence), effectiveAt: re.effectiveAt, gross: -amount,
      components: components.map(([id, value]) => [id, -value]) })
  }
  const allocationIds = new Set<string>()
  for (const allocation of allocations) {
    if (allocationIds.has(allocation.id) || allocation.effectiveAt < invoice.issueEffectiveAt)
      return refuse('invalid_history')
    allocationIds.add(allocation.id)
    const amount = units(allocation.money, currency)
    const disputed = allocation.disputedAmount === null ? null : units(allocation.disputedAmount, currency)
    if (amount <= 0n || disputed !== null && disputed > amount) return refuse('invalid_history')
    const change: Change = { sequence: BigInt(allocation.sequence), effectiveAt: allocation.effectiveAt,
      components: [], gross: 0n, allocated: amount, disputedAllocation: disputed ?? 0n,
      // Unknown remains unknown: only the independently known portions constrain the two partitions.
      undisputedAllocation: disputed === null ? 0n : amount - disputed }
    changes.push(change)
    if (allocation.reversal) {
      const r = allocation.reversal
      if (BigInt(r.sequence) <= change.sequence || r.effectiveAt < change.effectiveAt) return refuse('invalid_history')
      changes.push({ ...change, sequence: BigInt(r.sequence), effectiveAt: r.effectiveAt, allocated: -amount,
        disputedAllocation: -change.disputedAllocation, undisputedAllocation: -change.undisputedAllocation })
    }
  }
  if (changes.length > FINANCE_NATIVE_DISPUTE_LIMITS.eventsPerInvoice) return refuse('limit_exceeded')
  if (changes.reduce((count, change) => count + change.components.length, 0)
    > FINANCE_NATIVE_DISPUTE_LIMITS.componentChangesPerInvoice) return refuse('limit_exceeded')
  if (new Set(changes.map(change => change.sequence.toString())).size !== changes.length)
    return refuse('invalid_history')
  const known = [...changes].sort((a, b) => a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0)
  const effective = [...changes].sort((a, b) => a.effectiveAt < b.effectiveAt ? -1 : a.effectiveAt > b.effectiveAt ? 1
    : a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0)
  for (const prefix of known) {
    const balances = new Map<string, bigint>()
    let disputedGross = 0n, allocated = 0n, disputedAllocation = 0n, undisputedAllocation = 0n
    for (const change of effective) {
      if (change.sequence > prefix.sequence) continue
      for (const [id, amount] of change.components) {
        const balance = (balances.get(id) ?? 0n) + amount
        if (balance < 0n || balance > (caps.get(id) ?? -1n)) return refuse('capacity_exceeded')
        balances.set(id, balance)
      }
      disputedGross += change.gross; allocated += change.allocated
      disputedAllocation += change.disputedAllocation; undisputedAllocation += change.undisputedAllocation
      if (disputedGross < 0n || disputedGross > gross || allocated < 0n || allocated > gross)
        return refuse('capacity_exceeded')
      if (disputedAllocation < 0n || undisputedAllocation < 0n || disputedAllocation > disputedGross
        || undisputedAllocation > gross - disputedGross) return refuse('partition_conflict')
    }
  }
  const total = changes.reduce((sum, change) => sum + change.gross, 0n)
  return { invoiceId: invoice.invoiceId, invoiceEvidenceHash: invoice.invoiceEvidenceHash,
    disputedGross: financeMoneyFromMinorUnits(currency, total), activeDisputeIds: activeDisputeIds.sort() }
}
