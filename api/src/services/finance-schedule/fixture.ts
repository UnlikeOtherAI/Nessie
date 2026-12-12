import {
  FINANCE_SCHEDULE_CORRECTION_VERSION, FINANCE_SCHEDULE_DISPUTE_VERSION, FINANCE_SCHEDULE_POLICY_VERSION,
  type FinanceScheduleEvent, type FinanceScheduleInput,
} from '@nessie/schemas/finance-schedule'

/** Bounded fictional oracle for the machine interface. No CRM reads or live financial records. */
export function createFinanceScheduleOracleInput(tzdbVersion: string): FinanceScheduleInput {
  const organizationId = '11111111-1111-4111-8111-111111111111'
  const teamId = '22222222-2222-4222-8222-222222222222'
  const authority = { issuer: { organizationId, teamId,
    issuerId: '33333333-3333-4333-8333-333333333333', configurationVersion: 1 },
  ledger: { kind: 'native' as const, organizationId, teamId, ledgerId: '44444444-4444-4444-8444-444444444444' } }
  const at = '2026-11-01T00:00:00.000Z'
  const event = { version: 1, sourceId: 'fictional-ledger', generation: 'generation-1',
    effectiveAt: at, knownAt: at, committedSequence: '1' }
  const values = [
    ['A', 'GBP', '120', '2026-11-10'], ['B', 'GBP', '200', '2026-11-17'],
    ['C', 'GBP', '30', '2026-11-06'], ['D', 'GBP', '40', null], ['E', 'EUR', '100', '2026-11-10'],
  ] as const
  const events: FinanceScheduleEvent[] = values.flatMap(([id, currency, amount, dueDate]) => [
    { ...event, eventId: id + '-principal', documentId: id, kind: 'principal', sourceDocumentVersion: 'source-v1', status: 'issued',
      gross: { currency, amount }, dueDate },
    { ...event, eventId: id + '-dispute', documentId: id, kind: 'dispute', disputedGross: { currency, amount: '0' } },
    { ...event, eventId: id + '-association', documentId: id, kind: 'association', client: null },
  ])
  for (const [kind, amount] of [['payment', '50'], ['credit', '20']] as const) {
    events.push({ ...event, kind, eventId: 'A-' + kind, documentId: 'A', allocationId: kind + '-allocation',
      settlementDocumentId: kind + '-document', settlementDocumentVersion: 1, action: 'allocate',
      amount: { currency: 'GBP', amount }, disputedReduction: { currency: 'GBP', amount: '0' }, reversesEventId: null })
  }
  const coverage = (kind: FinanceScheduleEvent['kind']) => ({ state: 'complete' as const,
    effectiveThrough: '2026-11-07T15:00:00.000Z', knownThrough: '2026-11-07T15:00:00.000Z',
    committedSequence: '20', eventIds: events.filter(item => item.kind === kind).map(item => item.eventId) })
  return {
    organizationId, teamId, target: 'contractual_receivables', policyVersion: FINANCE_SCHEDULE_POLICY_VERSION,
    correctionVersion: FINANCE_SCHEDULE_CORRECTION_VERSION, disputeVersion: FINANCE_SCHEDULE_DISPUTE_VERSION,
    scheduleAsOfInstant: '2026-11-07T15:00:00.000Z',
    calendar: { timeZone: 'Europe/London', tzdbVersion, ruleVersion: 'iso8601-calendar-v1' },
    population: { basis: 'caller_authorised', manifestId: 'fictional-accessible-population', version: 1,
      scope: 'selected_team_accessible', coverage: 'complete', documentIds: values.map(([id]) => id),
      sourceIds: ['fictional-ledger'], clientFilter: null },
    sources: [{ sourceId: 'fictional-ledger', generation: 'generation-1', authority, originCommittedSequence: '20',
      components: { principal: coverage('principal'), payment: coverage('payment'), credit: coverage('credit'),
        dispute: coverage('dispute'), association: coverage('association') } }],
    documents: values.map(([documentId]) => ({
      documentId, sourceDocumentId: documentId, canonicalDocumentId: documentId,
      authority, sourceId: 'fictional-ledger', generation: 'generation-1' })),
    events, buckets: [{ id: 'week-1', start: '2026-11-07', end: '2026-11-14' },
      { id: 'week-2', start: '2026-11-14', end: '2026-11-21' }], scenario: null,
  }
}
