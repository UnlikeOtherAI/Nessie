import {
  type FinanceScheduleContribution, type FinanceScheduleDocument, type FinanceScheduleEvent,
  type FinanceScheduleExclusion, type FinanceScheduleInput, type FinanceSchedulePartition,
  type FinanceScheduleSource,
} from '@nessie/schemas/finance-schedule'
import { type FinanceCurrency, type FinanceMoney } from '@nessie/schemas/finance-money'
import { calculateFinanceBalance, financeMoneyFromMinorUnits, financeMoneyToMinorUnits } from '../finance-money/index.js'
import { canonicalScheduleJson, eventExclusion, requireSchedule, sourceCoverageState } from './validation.js'

type Allocation = Extract<FinanceScheduleEvent, { kind: 'payment' | 'credit' }>
function activeAllocations(events: Allocation[], currency: FinanceCurrency,
  exclusions: FinanceScheduleExclusion[]): Allocation[] {
  const originals = events.filter(event => event.action === 'allocate')
  const keys = originals.map(event => canonicalScheduleJson([event.kind, event.allocationId]))
  requireSchedule(new Set(keys).size === keys.length, 'invalid_event_history')
  const reversed = new Set<string>()
  for (const event of events) {
    const amount = unsigned(event.amount, currency)
    requireSchedule(amount > 0n, 'invalid_financial_components')
    if (event.disputedReduction) {
      requireSchedule(unsigned(event.disputedReduction, currency) <= amount, 'invalid_financial_components')
    }
    if (event.action === 'allocate') {
      requireSchedule(event.reversesEventId === null, 'invalid_event_history')
      continue
    }
    const original = originals.find(item => item.eventId === event.reversesEventId)
    requireSchedule(original && !reversed.has(original.eventId) && original.kind === event.kind
      && original.allocationId === event.allocationId && original.sourceId === event.sourceId
      && original.settlementDocumentId === event.settlementDocumentId
      && original.settlementDocumentVersion === event.settlementDocumentVersion
      && original.version < event.version && original.effectiveAt <= event.effectiveAt
      && original.knownAt <= event.knownAt, 'invalid_event_history')
    if (original.committedSequence !== null && event.committedSequence !== null) {
      requireSchedule(BigInt(original.committedSequence) < BigInt(event.committedSequence), 'invalid_event_history')
    }
    requireSchedule(original.amount.currency === event.amount.currency
      && financeMoneyToMinorUnits(original.amount) === financeMoneyToMinorUnits(event.amount)
      && (original.disputedReduction === null) === (event.disputedReduction === null), 'invalid_financial_components')
    if (original.disputedReduction && event.disputedReduction) {
      requireSchedule(original.disputedReduction.currency === event.disputedReduction.currency
        && financeMoneyToMinorUnits(original.disputedReduction) === financeMoneyToMinorUnits(event.disputedReduction),
      'invalid_financial_components')
    }
    reversed.add(original.eventId)
    exclusions.push({ documentId: event.documentId, eventId: original.eventId, reason: 'reversed_allocation' },
      { documentId: event.documentId, eventId: event.eventId, reason: 'allocation_reversal' })
  }
  return originals.filter(event => !reversed.has(event.eventId))
}
export function emptySchedulePartition(currency: FinanceCurrency,
  input: FinanceScheduleInput): FinanceSchedulePartition {
  const zero = () => financeMoneyFromMinorUnits(currency, 0n)
  return { disputed: zero(), overdue: zero(), datedOutside: zero(), unplaced: zero(), unresolved: zero(),
    buckets: input.buckets.map(bucket => ({ bucketId: bucket.id, amount: zero() })) }
}
function unsigned(value: FinanceMoney, currency: FinanceCurrency): bigint {
  requireSchedule(value.currency === currency, 'invalid_financial_components')
  const units = financeMoneyToMinorUnits(value)
  requireSchedule(units >= 0n, 'invalid_financial_components')
  return units
}
function classify(input: FinanceScheduleInput, date: string | null, businessDate: string) {
  if (date === null) return 'unplaced' as const
  if (date < businessDate) return 'overdue' as const
  return date < (input.buckets.at(-1)?.end ?? businessDate) ? 'in_horizon' as const : 'outside_horizon' as const
}
export function projectScheduleDocument(input: FinanceScheduleInput, document: FinanceScheduleDocument,
  source: FinanceScheduleSource, businessDate: string,
  exclusions: FinanceScheduleExclusion[]): FinanceScheduleContribution | null {
  const eligible: FinanceScheduleEvent[] = []
  for (const event of input.events.filter(item => item.documentId === document.documentId)) {
    const reason = eventExclusion(input, event, source)
    if (reason) exclusions.push({ documentId: event.documentId, eventId: event.eventId, reason })
    else eligible.push(event)
  }
  const latest = <T extends FinanceScheduleEvent>(events: T[]) => {
    const stream = events.sort((a, b) => b.version - a.version)
    for (const event of stream.slice(1)) {
      exclusions.push({ documentId: event.documentId, eventId: event.eventId, reason: 'superseded_revision' })
    }
    return stream[0]
  }
  const principal = latest(eligible.filter(event => event.kind === 'principal'))
  const dispute = latest(eligible.filter(event => event.kind === 'dispute'))
  const association = latest(eligible.filter(event => event.kind === 'association'))
  if (principal && principal.status !== 'issued') {
    exclusions.push({ documentId: document.documentId, eventId: principal.eventId, reason: principal.status })
    return null
  }
  if (input.population.clientFilter && !association) {
    exclusions.push({ documentId: document.documentId, eventId: null, reason: 'association_unresolved' })
    return null
  }
  if (input.population.clientFilter && association
    && canonicalScheduleJson(input.population.clientFilter) !== canonicalScheduleJson(association.client)) {
    exclusions.push({ documentId: document.documentId, eventId: association.eventId, reason: 'client_filter' })
    return null
  }
  const allocations = eligible.filter((event): event is Allocation => event.kind === 'payment' || event.kind === 'credit')
  const selectedEventIds = [...[principal, dispute, association].flatMap(event => event ? [event.eventId] : []),
    ...allocations.map(event => event.eventId)].sort()
  const assumption = input.scenario?.assumptions.find(item => item.documentId === document.documentId)
  if (assumption) requireSchedule(assumption.principalVersion === principal?.version, 'invalid_scenario')
  const scheduleDate = assumption?.expectedDate ?? principal?.dueDate ?? null
  const contribution: FinanceScheduleContribution = {
    document, principalVersion: principal?.version ?? null,
    sourceDocumentVersion: principal?.sourceDocumentVersion ?? null,
    selectedEventIds,
    currency: principal?.gross.currency ?? null,
    contractualDueDate: principal?.dueDate ?? null, scheduleDate,
    dateStatus: principal ? classify(input, scheduleDate, businessDate) : 'unknown',
    state: 'incomplete', outstanding: null, partition: null,
  }
  if (sourceCoverageState(input, source) !== 'complete' || !principal || !dispute || !association) return contribution
  const currency = principal.gross.currency
  const gross = unsigned(principal.gross, currency), disputedGross = unsigned(dispute.disputedGross, currency)
  requireSchedule(disputedGross <= gross, 'invalid_financial_components')
  const active = activeAllocations(allocations, currency, exclusions)
  let disputedReduction = 0n, undisputedReduction = 0n
  for (const allocation of active) {
    if (allocation.disputedReduction === null) continue
    const amount = unsigned(allocation.amount, currency)
    const reduction = unsigned(allocation.disputedReduction, currency)
    disputedReduction += reduction
    undisputedReduction += amount - reduction
  }
  requireSchedule(disputedReduction <= disputedGross && undisputedReduction <= gross - disputedGross,
    'invalid_financial_components')
  const outstanding = calculateFinanceBalance({ issued: principal.gross,
    allocatedPayments: active.filter(event => event.kind === 'payment').map(event => event.amount),
    allocatedCredits: active.filter(event => event.kind === 'credit').map(event => event.amount) })
  const remaining = financeMoneyToMinorUnits(outstanding)
  const disputedCapacity = disputedGross - disputedReduction
  const undisputedCapacity = gross - disputedGross - undisputedReduction
  // The remaining amount must fit both capacities. A missing split only matters if
  // more than one final partition can satisfy those bounds.
  const minimumDisputed = remaining > undisputedCapacity ? remaining - undisputedCapacity : 0n
  const maximumDisputed = remaining < disputedCapacity ? remaining : disputedCapacity
  const unresolved = minimumDisputed !== maximumDisputed
  const partition = emptySchedulePartition(currency, input)
  if (unresolved) partition.unresolved = outstanding
  else {
    partition.disputed = financeMoneyFromMinorUnits(currency, minimumDisputed)
    const remainder = financeMoneyFromMinorUnits(currency, remaining - minimumDisputed)
    if (contribution.dateStatus === 'overdue') partition.overdue = remainder
    else if (contribution.dateStatus === 'unplaced') partition.unplaced = remainder
    else if (contribution.dateStatus === 'outside_horizon') partition.datedOutside = remainder
    else {
      const index = input.buckets.findIndex(bucket => scheduleDate !== null
        && bucket.start <= scheduleDate && scheduleDate < bucket.end)
      requireSchedule(index >= 0, 'invalid_buckets')
      partition.buckets[index] = { bucketId: input.buckets[index]?.id ?? '', amount: remainder }
    }
  }
  return { ...contribution, state: unresolved ? 'unresolved_partition' : 'exact', outstanding, partition }
}
