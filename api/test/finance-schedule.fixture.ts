import assert from 'node:assert/strict'
import { type FinanceScheduleEvent, type FinanceScheduleInput } from '@nessie/schemas/finance-schedule'
import { createFinanceScheduleOracleInput } from '../src/services/finance-schedule/fixture.js'
import { createIntlFinanceScheduleCalendar, FinanceScheduleError } from '../src/services/finance-schedule/index.js'

export const calendar = createIntlFinanceScheduleCalendar()
export const oracle = () => createFinanceScheduleOracleInput(calendar.tzdbVersion)
export function refreshManifest(input: FinanceScheduleInput): FinanceScheduleInput {
  input.population.documentIds = input.documents.map(document => document.documentId)
  input.population.sourceIds = input.sources.map(source => source.sourceId)
  for (const source of input.sources) {
    for (const kind of ['principal', 'payment', 'credit', 'dispute', 'association'] as const) {
      source.components[kind].eventIds = input.events.filter(event =>
        event.sourceId === source.sourceId && event.kind === kind).map(event => event.eventId)
    }
  }
  return input
}
export function oneInvoice(): FinanceScheduleInput {
  const input = oracle()
  input.documents = input.documents.filter(document => document.documentId === 'A')
  input.events = input.events.filter(event => event.documentId === 'A' && event.kind !== 'payment' && event.kind !== 'credit')
  return refreshManifest(input)
}
export function principal(input: FinanceScheduleInput) {
  const result = input.events.find((event): event is Extract<FinanceScheduleEvent, { kind: 'principal' }> =>
    event.kind === 'principal')
  assert.ok(result)
  return result
}
export function payment(input: FinanceScheduleInput, overrides: Partial<Extract<FinanceScheduleEvent, { kind: 'payment' }>> = {}) {
  const event: Extract<FinanceScheduleEvent, { kind: 'payment' }> = {
    eventId: 'new-payment', documentId: 'A', version: 1, sourceId: 'fictional-ledger', generation: 'generation-1',
    kind: 'payment', action: 'allocate', allocationId: 'new-allocation', settlementDocumentId: 'receipt-1',
    settlementDocumentVersion: 1, amount: { currency: 'GBP', amount: '20' },
    disputedReduction: { currency: 'GBP', amount: '0' }, reversesEventId: null,
    effectiveAt: '2026-11-07T10:00:00.000Z', knownAt: '2026-11-07T10:00:00.000Z', committedSequence: '10', ...overrides,
  }
  input.events.push(event)
  refreshManifest(input)
  return event
}
export function failure(run: () => unknown, code: string) {
  assert.throws(run, (error: unknown) => error instanceof FinanceScheduleError && error.code === code)
}
