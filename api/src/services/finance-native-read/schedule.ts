import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { FinanceIssuerConfigurationSchema, type FinanceEconomicAuthority } from '@nessie/schemas'
import { FINANCE_SCHEDULE_POLICY_VERSION, FINANCE_SCHEDULE_CORRECTION_VERSION, FINANCE_SCHEDULE_DISPUTE_VERSION,
  FinanceScheduleInputSchema, FinanceScheduleInstantSchema, FinanceScheduleBucketSchema,
  type FinanceScheduleEvent, type FinanceScheduleInput, type FinanceScheduleSource } from '@nessie/schemas/finance-schedule'
import { calculateFinanceSchedule, FinanceScheduleError, type FinanceScheduleCalendar } from '../finance-schedule/index.js'
import { FinanceNativeDisputeError, readFinanceNativeDisputePrefix,
  financeNativeDisputeScheduleProjection } from '../finance-native-disputes/index.js'
import { FinanceNativeReadSnapshotSchema, FinanceNativeReadFilterSchema, nativeReadCoverage, readIdentity,
  refuseRead, type FinanceNativeReadPoint } from './boundary.js'
import { loadDocuments, stored } from './documents.js'
import { loadAllocations } from './settlements.js'
import { eventWindow, type ReadDb } from './snapshot.js'

export const FinanceNativeReadScheduleSchema = z.object({ snapshot: FinanceNativeReadSnapshotSchema,
  scheduleAsOfInstant: FinanceScheduleInstantSchema, calendar: FinanceScheduleInputSchema.shape.calendar,
  buckets: z.array(FinanceScheduleBucketSchema).min(1).max(100),
  filter: FinanceNativeReadFilterSchema.refine(value => value.basis === 'reviewed_association').nullable().default(null),
}).strict()
export type FinanceNativeReadSchedule = z.input<typeof FinanceNativeReadScheduleSchema>
export async function readNativeSchedule(tx: ReadDb, point: FinanceNativeReadPoint,
  request: z.output<typeof FinanceNativeReadScheduleSchema>, calendar: FinanceScheduleCalendar) {
  // The existing schedule engine has one as-of instant, so refuse a different knowledge/restatement convention.
  if (point.knownThrough !== request.scheduleAsOfInstant || point.effectiveThrough !== request.scheduleAsOfInstant)
    return refuseRead('invalid_boundary')
  const documents = await loadDocuments(tx, point, { kind: 'invoice', filter: request.filter, limit: 1001 })
  if (documents.length > 1000) return refuseRead('limit_exceeded')
  const issuer = await tx.$queryRaw<Array<{ configuration: unknown }>>(Prisma.sql`
    SELECT v.configuration FROM finance_native_issuer_versions v JOIN finance_native_events e
      ON e.ledger_id=v.ledger_id AND e.operation_id=v.operation_id
    WHERE ${eventWindow(point)} ORDER BY v.version DESC LIMIT 1`)
  const configuration = issuer[0] ? stored(FinanceIssuerConfigurationSchema, issuer[0].configuration) : null
  if (!configuration) return refuseRead('source_unavailable')
  const authority: FinanceEconomicAuthority = { issuer: configuration.reference,
    ledger: { kind: 'native', organizationId: point.organizationId, teamId: point.teamId, ledgerId: point.ledgerId } }
  const sourceId = 'native:' + point.ledgerId + ':' + authority.issuer.issuerId
  const generation = 'native-ledger-v1:' + point.ledgerId
  const invoiceIds = documents.map(document => document.value.id)
  const disputePrefix = await readFinanceNativeDisputePrefix(tx, point, invoiceIds).catch(error => {
    if (!(error instanceof FinanceNativeDisputeError)) throw error
    if (error.code === 'protocol_unavailable') return null
    return refuseRead(error.code === 'limit_exceeded' ? 'limit_exceeded' : 'invalid_history')
  })
  const disputes = disputePrefix && financeNativeDisputeScheduleProjection(disputePrefix, { sourceId, generation })
  const allocations = await loadAllocations(tx, point, { invoiceIds })
  const events: FinanceScheduleEvent[] = disputes ? [...disputes.events] : []
  for (const document of documents) {
    const base = { documentId: document.value.id, sourceId, generation, effectiveAt: document.event.effectiveAt,
      knownAt: document.event.knownAt, committedSequence: document.event.sequence, version: 1 }
    events.push({ ...base, kind: 'principal', eventId: document.event.operationId + ':principal',
      sourceDocumentVersion: document.value.evidenceHash, status: 'issued',
      gross: { currency: document.value.calculation.currency, amount: document.value.calculation.grossAmount },
      dueDate: document.dueDate }, { ...base, kind: 'association',
      eventId: document.associationEvent.operationId + ':association', version: document.value.association.revision,
      effectiveAt: document.associationEvent.effectiveAt, knownAt: document.associationEvent.knownAt,
      committedSequence: document.associationEvent.sequence, client: document.value.association.client })
  }
  for (const allocation of allocations) {
    const source = allocation.value.source
    const originalId = allocation.event.operationId + ':allocation'
    const base = { documentId: allocation.value.invoiceId, sourceId, generation,
      kind: source.kind === 'credit' ? 'credit' as const : 'payment' as const,
      allocationId: allocation.value.id,
      settlementDocumentId: source.kind === 'credit' ? source.creditId : source.settlementId,
      settlementDocumentVersion: 1, amount: allocation.value.money, disputedReduction: allocation.value.disputedAmount }
    events.push({ ...base, eventId: originalId, version: 1, action: 'allocate', reversesEventId: null,
      effectiveAt: allocation.event.effectiveAt, knownAt: allocation.event.knownAt,
      committedSequence: allocation.event.sequence })
    if (allocation.reversal) events.push({ ...base, eventId: allocation.reversal.event.operationId + ':reversal',
      version: 2, action: 'reverse', reversesEventId: originalId, effectiveAt: allocation.reversal.event.effectiveAt,
      knownAt: allocation.reversal.event.knownAt, committedSequence: allocation.reversal.event.sequence })
  }
  if (events.length > 10000) return refuseRead('limit_exceeded')
  events.sort((a, b) => BigInt(a.committedSequence!) < BigInt(b.committedSequence!) ? -1
    : BigInt(a.committedSequence!) > BigInt(b.committedSequence!) ? 1 : a.eventId < b.eventId ? -1 : 1)
  const coverage = (kind: FinanceScheduleEvent['kind'], state: 'complete' | 'unavailable' = 'complete') => ({ state,
    effectiveThrough: point.effectiveThrough, knownThrough: point.knownThrough,
    committedSequence: point.throughSequence,
    eventIds: events.filter(event => event.kind === kind).map(event => event.eventId) })
  const source: FinanceScheduleSource = { sourceId, generation, authority,
    originCommittedSequence: point.throughSequence,
    components: { principal: coverage('principal'), payment: coverage('payment'), credit: coverage('credit'),
      dispute: disputes?.component ?? coverage('dispute', 'unavailable'), association: coverage('association') } }
  const population = { basis: 'caller_authorised' as const, scope: 'selected_team_accessible' as const,
    version: 1, coverage: 'complete' as const, documentIds: invoiceIds,
    sourceIds: [sourceId], clientFilter: request.filter?.client ?? null,
    manifestId: 'native-read:' + readIdentity({ point, filter: request.filter, sourceId }) }
  const input: FinanceScheduleInput = FinanceScheduleInputSchema.parse({ organizationId: point.organizationId,
    teamId: point.teamId, target: 'contractual_receivables', policyVersion: FINANCE_SCHEDULE_POLICY_VERSION,
    correctionVersion: FINANCE_SCHEDULE_CORRECTION_VERSION, disputeVersion: FINANCE_SCHEDULE_DISPUTE_VERSION,
    scheduleAsOfInstant: request.scheduleAsOfInstant, calendar: request.calendar, population, sources: [source],
    documents: documents.map(document => ({ documentId: document.value.id, sourceDocumentId: document.value.id,
      canonicalDocumentId: document.value.id, authority: document.value.authority, sourceId, generation })),
    events, buckets: request.buckets, scenario: null })
  try {
    return { input, output: calculateFinanceSchedule(input, calendar),
      coverage: { ...nativeReadCoverage(point), disputes: disputes ? 'complete' as const : 'unavailable' as const },
      disputePrefix, unavailableComponents: disputes ? [] as const : ['native_dispute_history'] as const }
  } catch (error) {
    if (!(error instanceof FinanceScheduleError)) throw error
    if (error.code === 'calendar_unavailable' || error.code === 'tzdb_version_unavailable')
      return refuseRead('source_unavailable')
    if (error.code === 'invalid_input' || error.code === 'invalid_buckets' || error.code === 'invalid_scenario')
      return refuseRead('invalid_request')
    return refuseRead('invalid_history')
  }
}
