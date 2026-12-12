import type { FinanceMoney, FinanceNativeRefund } from '@nessie/schemas'
import { financeMoneyToMinorUnits } from '../finance-money/exact.js'
import type { Recorded } from '../finance-native-read/documents.js'
import type { RecordedAllocation } from '../finance-native-read/settlements.js'
import { refuseAllocation as refuse } from './errors.js'

export type FinanceNativeCapacityChange =
  | { kind: 'allocation' | 'refund'; money: FinanceMoney; effectiveDate: string }
  | { kind: 'reversal'; allocationId: string; effectiveDate: string }
type Change = { date: string; units: bigint; sequence: bigint }
const min = (a: bigint, b: bigint) => a < b ? a : b
const max = (a: bigint, b: bigint) => a > b ? a : b

/** Point updates retain the min/max effective prefix at each known/sequence prefix in O(n log n).
 * Equal effective instants occupy one leaf, matching the reader's inclusive event window.
 */
function checkPrefixes(changes: Change[], capacity: bigint, openedDate: string,
  failure: 'invalid_history' | 'capacity_exceeded') {
  const dates = [...new Set(changes.map(item => item.date))].sort()
  const positions = new Map(dates.map((date, index) => [date, index]))
  const size = 2 ** Math.ceil(Math.log2(Math.max(dates.length, 1)))
  const sums: bigint[] = Array(2 * size).fill(0n)
  const lows: bigint[] = Array(2 * size).fill(0n)
  const highs: bigint[] = Array(2 * size).fill(0n)
  let previous = 0n
  for (const change of [...changes].sort((a, b) => a.sequence < b.sequence ? -1 : a.sequence > b.sequence ? 1 : 0)) {
    if (change.sequence <= previous || change.date < openedDate) return refuse(failure)
    previous = change.sequence
    let index = size + positions.get(change.date)!
    sums[index] = sums[index]! + change.units
    lows[index] = min(0n, sums[index]!)
    highs[index] = max(0n, sums[index]!)
    while (index > 1) {
      index = Math.floor(index / 2)
      const left = 2 * index, right = left + 1
      sums[index] = sums[left]! + sums[right]!
      lows[index] = min(lows[left]!, sums[left]! + lows[right]!)
      highs[index] = max(highs[left]!, sums[left]! + highs[right]!)
    }
    if (lows[1]! < 0n || highs[1]! > capacity) return refuse(failure)
  }
}

/** Check retained history before considering a new latest-known event, then all affected prefixes.
 * A new event cannot change earlier known/sequence prefixes. No current-total shortcut or floating point.
 */
export function assertFinanceNativeCapacityHistory(original: FinanceMoney, openedDate: string,
  allocations: readonly RecordedAllocation[], refunds: readonly Recorded<FinanceNativeRefund>[],
  pending: FinanceNativeCapacityChange): void {
  const capacity = financeMoneyToMinorUnits(original)
  const changes: Change[] = []
  const units = (money: FinanceMoney) => {
    if (money.currency !== original.currency) return refuse('invalid_history')
    const value = financeMoneyToMinorUnits(money)
    if (value <= 0n) return refuse('invalid_history')
    return value
  }
  const allocationIds = new Set<string>()
  for (const allocation of allocations) {
    if (allocationIds.has(allocation.value.id)) return refuse('invalid_history')
    allocationIds.add(allocation.value.id)
    const amount = units(allocation.value.money)
    changes.push({ date: allocation.value.effectiveDate, units: amount, sequence: BigInt(allocation.event.sequence) })
    if (allocation.reversal) {
      if (allocation.reversal.value.allocationId !== allocation.value.id
        || allocation.reversal.value.effectiveDate < allocation.value.effectiveDate
        || BigInt(allocation.reversal.event.sequence) <= BigInt(allocation.event.sequence))
        return refuse('invalid_history')
      changes.push({ date: allocation.reversal.value.effectiveDate, units: -amount,
        sequence: BigInt(allocation.reversal.event.sequence) })
    }
  }
  const refundIds = new Set<string>()
  for (const refund of refunds) {
    if (refundIds.has(refund.value.id)) return refuse('invalid_history')
    refundIds.add(refund.value.id)
    changes.push({ date: refund.value.refundedDate, units: units(refund.value.money),
      sequence: BigInt(refund.event.sequence) })
  }
  checkPrefixes(changes, capacity, openedDate, 'invalid_history')
  if (pending.effectiveDate < openedDate) return refuse('invalid_effective_date')
  const sequence = changes.reduce((last, change) => max(last, change.sequence), 0n) + 1n
  if (pending.kind === 'reversal') {
    const allocation = allocations.find(item => item.value.id === pending.allocationId)
    if (!allocation) return refuse('source_not_found')
    if (allocation.reversal) return refuse('already_reversed')
    if (pending.effectiveDate < allocation.value.effectiveDate) return refuse('invalid_effective_date')
    changes.push({ date: pending.effectiveDate, units: -units(allocation.value.money), sequence })
  } else {
    if (pending.money.currency !== original.currency) return refuse('incompatible_scope')
    changes.push({ date: pending.effectiveDate, units: units(pending.money), sequence })
  }
  checkPrefixes(changes, capacity, openedDate, 'capacity_exceeded')
}
