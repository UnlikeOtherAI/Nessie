import { createHash } from 'node:crypto'
import {
  FinanceScheduleInputSchema, type FinanceScheduleDocument, type FinanceScheduleEvent,
  type FinanceScheduleInput, type FinanceScheduleSource,
} from '@nessie/schemas/finance-schedule'
import { financeMoneyToMinorUnits } from '../finance-money/index.js'
import { hasSameFinanceEconomicAuthority } from '@nessie/schemas'

export type FinanceScheduleErrorCode = 'invalid_input' | 'scope_mismatch' | 'manifest_mismatch'
  | 'duplicate_economic_identity' | 'source_generation_mismatch' | 'invalid_event_history'
  | 'invalid_buckets' | 'calendar_unavailable' | 'tzdb_version_unavailable' | 'invalid_scenario'
  | 'invalid_financial_components' | 'amount_out_of_range'
export class FinanceScheduleError extends Error {
  constructor(readonly code: FinanceScheduleErrorCode) {
    super(code)
    this.name = 'FinanceScheduleError'
  }
}
export function requireSchedule(condition: unknown, code: FinanceScheduleErrorCode): asserts condition {
  if (!condition) throw new FinanceScheduleError(code)
}
export function canonicalScheduleJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalScheduleJson).join(',') + ']'
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>
    return '{' + Object.keys(record).sort().map(key =>
      JSON.stringify(key) + ':' + canonicalScheduleJson(record[key])).join(',') + '}'
  }
  return JSON.stringify(value)
}
export function digestFinanceScheduleInput(input: FinanceScheduleInput): string {
  return 'sha256:' + createHash('sha256').update(canonicalScheduleJson(input)).digest('hex')
}
function unique(values: string[], code: FinanceScheduleErrorCode = 'manifest_mismatch'): void {
  requireSchedule(new Set(values).size === values.length, code)
}
function sameSet(left: string[], right: string[]): void {
  unique(left)
  unique(right)
  requireSchedule(left.length === right.length && left.every(value => right.includes(value)), 'manifest_mismatch')
}
function inScope(input: FinanceScheduleInput, value: { organizationId: string; teamId: string }): void {
  requireSchedule(input.organizationId === value.organizationId && input.teamId === value.teamId, 'scope_mismatch')
}
function economicKey(document: FinanceScheduleDocument): string {
  const { issuer, ledger } = document.authority
  return canonicalScheduleJson({ issuerId: issuer.issuerId, ledger, documentId: document.canonicalDocumentId })
}
function validateSource(input: FinanceScheduleInput, source: FinanceScheduleSource): void {
  inScope(input, source.authority.issuer)
  const native = source.authority.ledger.kind === 'native'
  requireSchedule(native === (source.originCommittedSequence !== null), 'invalid_event_history')
  for (const kind of ['principal', 'payment', 'credit', 'dispute', 'association'] as const) {
    const coverage = source.components[kind]
    requireSchedule(native === (coverage.committedSequence !== null), 'invalid_event_history')
    sameSet(coverage.eventIds, input.events.filter(event => event.sourceId === source.sourceId && event.kind === kind)
      .map(event => event.eventId))
  }
}
export function readScheduleInput(value: FinanceScheduleInput): FinanceScheduleInput {
  const parsed = FinanceScheduleInputSchema.safeParse(value)
  requireSchedule(parsed.success, 'invalid_input')
  const input = parsed.data
  sameSet(input.population.documentIds, input.documents.map(document => document.documentId))
  sameSet(input.population.sourceIds, input.sources.map(source => source.sourceId))
  unique(input.events.map(event => event.eventId), 'invalid_event_history')
  unique(input.documents.map(economicKey), 'duplicate_economic_identity')
  unique(input.documents.map(document => canonicalScheduleJson([document.sourceId, document.sourceDocumentId])),
    'duplicate_economic_identity')
  if (input.population.clientFilter) inScope(input, input.population.clientFilter)
  for (const source of input.sources) validateSource(input, source)
  const nativeSequences = input.sources.filter(source => source.authority.ledger.kind === 'native')
    .map(source => source.originCommittedSequence)
  requireSchedule(new Set(nativeSequences).size <= 1, 'invalid_event_history')
  const sourceAuthorities = new Map<string, FinanceScheduleSource>()
  for (const source of input.sources) {
    const key = canonicalScheduleJson({ issuerId: source.authority.issuer.issuerId, ledger: source.authority.ledger })
    const prior = sourceAuthorities.get(key)
    if (prior) {
      requireSchedule(prior.generation === source.generation, 'source_generation_mismatch')
      throw new FinanceScheduleError('manifest_mismatch')
    }
    sourceAuthorities.set(key, source)
  }
  for (const document of input.documents) {
    inScope(input, document.authority.issuer)
    const source = input.sources.find(item => item.sourceId === document.sourceId)
    requireSchedule(source, 'manifest_mismatch')
    requireSchedule(document.generation === source.generation, 'source_generation_mismatch')
    requireSchedule(hasSameFinanceEconomicAuthority(source.authority, document.authority), 'scope_mismatch')
  }
  // This version accepts linked credits, never an in-place edit of issued economic evidence.
  for (const document of input.documents) {
    const source = input.sources.find(item => item.sourceId === document.sourceId)
    requireSchedule(source, 'manifest_mismatch')
    const principals = input.events.filter(event => event.documentId === document.documentId
      && eventExclusion(input, event, source) === null).filter(event => event.kind === 'principal')
      .sort((a, b) => a.version - b.version)
    const issued = principals.find(event => event.status === 'issued')
    if (!issued) continue
    for (const principal of principals.filter(event => event.version >= issued.version)) {
      requireSchedule(principal.gross.currency === issued.gross.currency
        && financeMoneyToMinorUnits(principal.gross) === financeMoneyToMinorUnits(issued.gross)
        && principal.dueDate === issued.dueDate, 'invalid_financial_components')
      requireSchedule(principal.status !== 'draft' && principal.status !== 'evidence_only'
        && (document.authority.ledger.kind !== 'native' || principal.status !== 'void'), 'invalid_event_history')
    }
  }
  const revisions: string[] = []
  const allocationDestinations = new Map<string, string>()
  for (const event of input.events) {
    const document = input.documents.find(item => item.documentId === event.documentId)
    requireSchedule(document && document.sourceId === event.sourceId, 'manifest_mismatch')
    requireSchedule(document.generation === event.generation, 'source_generation_mismatch')
    requireSchedule((document.authority.ledger.kind === 'native') === (event.committedSequence !== null),
      'invalid_event_history')
    if (event.kind === 'association' && event.client) inScope(input, event.client)
    if (event.kind === 'payment' || event.kind === 'credit') {
      const identity = canonicalScheduleJson([event.sourceId, event.kind, event.allocationId])
      const destination = allocationDestinations.get(identity)
      requireSchedule(destination === undefined || destination === event.documentId, 'invalid_event_history')
      allocationDestinations.set(identity, event.documentId)
    }
    const stream = event.kind === 'payment' || event.kind === 'credit' ? event.allocationId : event.kind
    revisions.push(canonicalScheduleJson([event.documentId, event.kind, stream, event.version]))
  }
  unique(revisions, 'invalid_event_history')
  if (input.scenario) unique(input.scenario.assumptions.map(assumption => assumption.documentId), 'invalid_scenario')
  return input
}
export function sourceCoverageState(input: FinanceScheduleInput, source: FinanceScheduleSource) {
  const states = Object.values(source.components).map(coverage => {
    if (coverage.state !== 'complete') return coverage.state
    if (coverage.knownThrough < input.scheduleAsOfInstant || coverage.effectiveThrough < input.scheduleAsOfInstant) {
      return 'stale' as const
    }
    if (source.originCommittedSequence !== null && coverage.committedSequence !== null
      && BigInt(coverage.committedSequence) < BigInt(source.originCommittedSequence)) return 'partial' as const
    return 'complete' as const
  })
  return states.includes('unavailable') ? 'unavailable' : states.includes('partial') ? 'partial'
    : states.includes('stale') ? 'stale' : 'complete'
}
export function eventExclusion(input: FinanceScheduleInput, event: FinanceScheduleEvent,
  source: FinanceScheduleSource) {
  if (event.knownAt > input.scheduleAsOfInstant) return 'not_known_at_cutoff' as const
  if (event.effectiveAt > input.scheduleAsOfInstant) return 'not_effective_at_cutoff' as const
  if (source.originCommittedSequence !== null && event.committedSequence !== null
    && BigInt(event.committedSequence) > BigInt(source.originCommittedSequence)) return 'after_origin_sequence' as const
  return null
}
