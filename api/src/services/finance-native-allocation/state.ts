import type { FinanceEconomicAuthority, FinanceNativeAllocationSource } from '@nessie/schemas'
import { FinanceNativeAllocationSourceSchema, hasSameFinanceEconomicAuthority } from '@nessie/schemas'
import { FinanceMoneyError } from '../finance-money/index.js'
import { canonicalFinanceNativeJson, type FinanceNativeTransaction } from '../finance-native-core/index.js'
import { readInvoiceBalance, readSourceCapacity } from '../finance-native-read/balances.js'
import { FinanceNativeReadError, type FinanceNativeReadPoint } from '../finance-native-read/boundary.js'
import { assertFinanceNativeCapacityHistory, type FinanceNativeCapacityChange } from './history.js'
import { refuseAllocation as refuse } from './errors.js'

export type AllocationContext = Pick<FinanceNativeTransaction, 'tx' | 'ledgerId' | 'organizationId' | 'teamId'>

/** Canonical capacity inputs for both review and the locked ledger writer. */
export async function allocationReadPoint(context: AllocationContext, expected: string) {
  const ledger = await context.tx.financeNativeLedger.findFirst({ where: { id: context.ledgerId,
    organizationId: context.organizationId, teamId: context.teamId }, select: { lastSequence: true } })
  if (!ledger) return refuse('source_not_found')
  if (ledger.lastSequence !== BigInt(expected)) return refuse('stale_sequence')
  const last = await context.tx.financeNativeEvent.findFirst({ where: { ledgerId: context.ledgerId },
    orderBy: { sequence: 'desc' }, select: { sequence: true, knownAt: true } })
  if (!last || last.sequence !== ledger.lastSequence) return refuse('invalid_history')
  // This is an internal admission horizon, not an as-of-now report. Include all retained future-effective effects.
  const point: FinanceNativeReadPoint = { organizationId: context.organizationId, teamId: context.teamId,
    ledgerId: context.ledgerId, throughSequence: expected, knownThrough: last.knownAt.toISOString(),
    effectiveThrough: '9999-12-31T23:59:59.999Z' }
  return point
}
const anchors = (context: AllocationContext, authority: FinanceEconomicAuthority) => {
  const issuer = authority.issuer, ledger = authority.ledger
  if (issuer.organizationId !== context.organizationId || issuer.teamId !== context.teamId
    || ledger.kind !== 'native' || ledger.organizationId !== context.organizationId
    || ledger.teamId !== context.teamId || ledger.ledgerId !== context.ledgerId) return refuse('incompatible_scope')
}
async function nativeHistory<T>(work: () => Promise<T>): Promise<T> {
  try { return await work() }
  catch (error) {
    if (error instanceof FinanceNativeReadError) return refuse(error.code === 'not_found'
      ? 'source_not_found' : error.code === 'invalid_history' ? 'invalid_history' : 'history_unavailable')
    if (error instanceof FinanceMoneyError) return refuse('invalid_history')
    throw error
  }
}
export async function sourceState(context: AllocationContext, point: FinanceNativeReadPoint,
  source: FinanceNativeAllocationSource) {
  const state = await nativeHistory(() => readSourceCapacity(context.tx, point, source))
  anchors(context, state.compatibility.authority)
  const debtor = state.compatibility.economicDebtor
  if (debtor.organizationId !== context.organizationId || debtor.teamId !== context.teamId)
    return refuse('incompatible_scope')
  return state
}
export async function destinationState(context: AllocationContext, point: FinanceNativeReadPoint,
  source: Awaited<ReturnType<typeof sourceState>>, invoiceId: string) {
  const destination = await nativeHistory(() => readInvoiceBalance(context.tx, point, invoiceId))
  anchors(context, destination.document.value.authority)
  if (!hasSameFinanceEconomicAuthority(source.compatibility.authority, destination.document.value.authority)
    || canonicalFinanceNativeJson(source.compatibility.economicDebtor)
      !== canonicalFinanceNativeJson(destination.document.value.economicDebtor)
    || source.compatibility.currency !== destination.balance.gross.currency) return refuse('incompatible_scope')
  return destination
}
export function conserveSource(state: Awaited<ReturnType<typeof sourceState>>,
  pending: FinanceNativeCapacityChange) {
  const value = state.record.value
  const openedDate = 'issueDate' in value ? value.issueDate : value.receivedDate
  assertFinanceNativeCapacityHistory(state.capacity.original, openedDate, state.allocations, state.refunds, pending)
}
export function conserveDestination(state: Awaited<ReturnType<typeof destinationState>>,
  pending: FinanceNativeCapacityChange) {
  assertFinanceNativeCapacityHistory(state.balance.gross, state.document.value.issueDate,
    state.allocations, [], pending)
}
export async function allocationState(context: AllocationContext, point: FinanceNativeReadPoint,
  allocationId: string) {
  const row = await context.tx.financeNativeAllocation.findFirst({
    where: { ledgerId: context.ledgerId, id: allocationId }, select: {
      settlementId: true, creditId: true, invoiceId: true } })
  if (!row || Boolean(row.settlementId) === Boolean(row.creditId)) return refuse('source_not_found')
  const source = FinanceNativeAllocationSourceSchema.parse(row.settlementId
    ? { kind: 'settlement', settlementId: row.settlementId } : { kind: 'credit', creditId: row.creditId })
  const state = await sourceState(context, point, source)
  const allocation = state.allocations.find(item => item.value.id === allocationId.toLowerCase())
  if (!allocation || allocation.value.invoiceId !== row.invoiceId) return refuse('invalid_history')
  const destination = await destinationState(context, point, state, row.invoiceId)
  return { state, allocation, destination }
}
