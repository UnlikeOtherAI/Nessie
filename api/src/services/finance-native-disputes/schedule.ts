import type { FinanceScheduleEvent, FinanceScheduleCoverage } from '@nessie/schemas/finance-schedule'
import type { FinanceNativeDisputePrefix } from '@nessie/schemas/finance-native-disputes'

/** Derived exact-prefix observations, not fabricated ledger events or assertions about external disputes.
 * Read this prefix inside the schedule's admitted snapshot, with its exact complete invoice population.
 */
export function financeNativeDisputeScheduleProjection(prefix: FinanceNativeDisputePrefix,
  source: { sourceId: string; generation: string }) {
  const coverage = prefix.coverage
  const events: FinanceScheduleEvent[] = prefix.invoices.map(invoice => ({ kind: 'dispute',
    eventId: 'native-dispute-prefix:' + coverage.commitment + ':' + invoice.invoiceId,
    documentId: invoice.invoiceId, version: 1, ...source,
    knownAt: coverage.knownThrough, effectiveAt: coverage.effectiveThrough,
    committedSequence: coverage.throughSequence, disputedGross: invoice.disputedGross,
  }))
  const component: FinanceScheduleCoverage = { state: 'complete', effectiveThrough: coverage.effectiveThrough,
    knownThrough: coverage.knownThrough, committedSequence: coverage.throughSequence,
    eventIds: events.map(event => event.eventId) }
  return { events, component, evidence: coverage }
}
