import test from 'node:test'
import assert from 'node:assert/strict'
import { FinanceScheduleOutputSchema, type FinanceScheduleInput } from '@nessie/schemas/finance-schedule'
type FinanceClientRef = NonNullable<FinanceScheduleInput['population']['clientFilter']>
import { calculateFinanceSchedule } from '../src/services/finance-schedule/index.js'
import { calendar, failure, oneInvoice, oracle, payment, principal, refreshManifest } from './finance-schedule.fixture.js'

const calculate = (input: ReturnType<typeof oracle>) => calculateFinanceSchedule(input, calendar)
const source = (input: ReturnType<typeof oracle>) => { const value = input.sources[0]; assert.ok(value); return value }
test('half-open Nov 7/14/21 boundaries retain due today and exclude the horizon end', () => {
  for (const [date, bucket, category] of [
    ['2026-11-06', null, 'overdue'], ['2026-11-07', 0, 'in_horizon'],
    ['2026-11-14', 1, 'in_horizon'], ['2026-11-21', null, 'outside_horizon'],
  ] as const) {
    const input = oneInvoice()
    principal(input).dueDate = date
    const result = calculate(input), contribution = result.contributions[0]
    assert.equal(contribution?.dateStatus, category)
    if (bucket !== null) assert.equal(contribution?.partition?.buckets[bucket]?.amount.amount, '120.00')
  }
})
test('incomplete payment coverage cannot report exact 70 or an exact aggregate', () => {
  const input = oracle()
  input.events = input.events.filter(event => event.kind !== 'credit')
  refreshManifest(input)
  source(input).components.payment.state = 'partial'
  const result = calculate(input)
  assert.equal(result.state, 'partial')
  assert.equal(result.freshness, 'partial')
  assert.deepEqual(result.reconciliation, { state: 'incomplete', currencies: null })
  assert.ok(result.contributions.every(item => item.outstanding === null && item.partition === null))
})
test('each required component, explicit population coverage and native watermark can prevent completeness', () => {
  for (const kind of ['principal', 'payment', 'credit', 'dispute', 'association'] as const) {
    const input = oneInvoice()
    source(input).components[kind].state = 'partial'
    assert.equal(calculate(input).contributions[0]?.outstanding, null)
  }
  const partial = oneInvoice()
  partial.population.coverage = 'partial'
  assert.deepEqual(calculate(partial).reconciliation, { state: 'incomplete', currencies: null })
  const sequence = oneInvoice()
  source(sequence).components.payment.committedSequence = '19'
  assert.equal(calculate(sequence).state, 'partial')
  const absent = oneInvoice()
  absent.events = absent.events.filter(event => event.kind !== 'dispute')
  refreshManifest(absent)
  assert.equal(calculate(absent).contributions[0]?.outstanding, null)
})
test('stale, unavailable and complete-zero are different from an unobserved zero', () => {
  const stale = oneInvoice()
  source(stale).components.payment.knownThrough = '2026-11-07T14:59:59.999Z'
  assert.equal(calculate(stale).state, 'stale')
  assert.equal(calculate(stale).reconciliation.state, 'incomplete')
  const unavailable = oneInvoice()
  source(unavailable).components.principal.state = 'unavailable'
  assert.equal(calculate(unavailable).state, 'unavailable')
  const empty = oneInvoice()
  empty.documents = []; empty.events = []
  refreshManifest(empty)
  assert.equal(calculate(empty).state, 'complete_zero')
  empty.population.coverage = 'unavailable'
  assert.equal(calculate(empty).state, 'unavailable')
})
test('a Monday payment first known Friday cannot rewrite Tuesday; Friday is a different run', () => {
  const input = oneInvoice()
  const event = payment(input, { effectiveAt: '2026-11-02T10:00:00.000Z',
    knownAt: '2026-11-06T10:00:00.000Z' })
  input.scheduleAsOfInstant = '2026-11-03T15:00:00.000Z'
  input.buckets = [{ id: 'week', start: '2026-11-03', end: '2026-11-10' }]
  const tuesday = calculate(input)
  assert.equal(tuesday.contributions[0]?.outstanding?.amount, '120.00')
  assert.ok(tuesday.exclusions.some(item => item.eventId === event.eventId && item.reason === 'not_known_at_cutoff'))
  const preserved = JSON.stringify(tuesday)
  input.scheduleAsOfInstant = '2026-11-06T15:00:00.000Z'
  input.buckets = [{ id: 'week', start: '2026-11-06', end: '2026-11-13' }]
  assert.equal(calculate(input).contributions[0]?.outstanding?.amount, '100.00')
  assert.equal(JSON.stringify(tuesday), preserved)
})
test('exact origin ties use committed sequence; later effective events do not reduce opening exposure', () => {
  const input = oneInvoice()
  payment(input, { effectiveAt: input.scheduleAsOfInstant, knownAt: input.scheduleAsOfInstant, committedSequence: '20' })
  const before = calculate(input)
  assert.equal(before.contributions[0]?.outstanding?.amount, '100.00')
  source(input).originCommittedSequence = '19'
  const after = calculate(input)
  assert.equal(after.contributions[0]?.outstanding?.amount, '120.00')
  assert.ok(after.exclusions.some(item => item.reason === 'after_origin_sequence'))
  const future = oneInvoice()
  payment(future, { effectiveAt: '2026-11-07T15:00:00.001Z' })
  assert.equal(calculate(future).contributions[0]?.outstanding?.amount, '120.00')
  assert.ok(calculate(future).exclusions.some(item => item.reason === 'not_effective_at_cutoff'))
})
test('source generations, explicit manifest membership and cross-team references cannot drift', () => {
  const generation = oneInvoice()
  principal(generation).generation = 'generation-2'
  failure(() => calculate(generation), 'source_generation_mismatch')
  const population = oneInvoice()
  population.population.documentIds = []
  failure(() => calculate(population), 'manifest_mismatch')
  const missingEvent = oneInvoice()
  source(missingEvent).components.principal.eventIds = []
  failure(() => calculate(missingEvent), 'manifest_mismatch')
  const scope = oneInvoice()
  scope.teamId = '99999999-9999-4999-8999-999999999999'
  failure(() => calculate(scope), 'scope_mismatch')
})
test('exact client filtering is independent of labels and unassigned obligations remain in team totals', () => {
  const input = oneInvoice(), client: FinanceClientRef = { organizationId: input.organizationId, teamId: input.teamId,
    provider: 'deepcrm', authorityBindingId: '55555555-5555-4555-8555-555555555555',
    nativeObjectId: 'fictional-business-object', nativeRecordId: 'fictional-business-record' }
  assert.equal(calculate(input).contributions[0]?.outstanding?.amount, '120.00')
  input.population.clientFilter = client
  assert.equal(calculate(input).state, 'complete_zero')
  const association = input.events.find(event => event.kind === 'association')
  assert.ok(association?.kind === 'association')
  association.client = client
  assert.equal(calculate(input).contributions[0]?.outstanding?.amount, '120.00')
  association.client = { ...client, nativeRecordId: 'another-record' }
  assert.equal(calculate(input).state, 'complete_zero')
})
test('London spring/autumn UTC cutoffs use pinned local dates independently of host timezone', () => {
  for (const [instant, expected] of [
    ['2026-03-29T00:30:00.000Z', '2026-03-29'], ['2026-03-29T23:30:00.000Z', '2026-03-30'],
    ['2026-10-24T23:30:00.000Z', '2026-10-25'], ['2026-10-25T23:30:00.000Z', '2026-10-25'],
  ]) {
    assert.ok(instant && expected)
    const input = oneInvoice()
    input.scheduleAsOfInstant = instant
    input.events.forEach(event => { event.effectiveAt = '2026-01-01T00:00:00.000Z'; event.knownAt = event.effectiveAt })
    Object.values(source(input).components).forEach(coverage => {
      coverage.effectiveThrough = instant; coverage.knownThrough = instant
    })
    input.buckets = [{ id: 'day', start: expected, end: expected < '2026-04-01' ? '2026-04-01' : '2026-11-01' }]
    principal(input).dueDate = expected
    const before = process.env.TZ
    try {
      for (const zone of ['UTC', 'America/Los_Angeles', 'Asia/Tokyo']) {
        process.env.TZ = zone
        assert.equal(calculate(input).businessDate, expected)
        assert.equal(calculate(input).contributions[0]?.partition?.buckets[0]?.amount.amount, '120.00')
      }
    } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before }
  }
})
test('unknown timezone/tzdb, noncontiguous/reversed buckets and duplicate bucket IDs refuse', () => {
  const version = oneInvoice()
  version.calendar.tzdbVersion = 'uninstalled-version'
  failure(() => calculate(version), 'tzdb_version_unavailable')
  const zone = oneInvoice()
  zone.calendar.timeZone = 'fictional/unavailable'
  failure(() => calculate(zone), 'calendar_unavailable')
  for (const buckets of [
    [{ id: 'a', start: '2026-11-08', end: '2026-11-14' }],
    [{ id: 'a', start: '2026-11-07', end: '2026-11-07' }],
    [{ id: 'a', start: '2026-11-07', end: '2026-11-14' }, { id: 'b', start: '2026-11-15', end: '2026-11-21' }],
    [{ id: 'a', start: '2026-11-07', end: '2026-11-14' }, { id: 'a', start: '2026-11-14', end: '2026-11-21' }],
  ]) {
    const input = oneInvoice(); input.buckets = buckets
    failure(() => calculate(input), 'invalid_buckets')
  }
})

test('duplicate writer source generations and inconsistent native snapshots refuse', () => {
  const input = oneInvoice(), first = source(input)
  const duplicate = structuredClone(first)
  duplicate.sourceId = 'duplicate-feed'; duplicate.generation = 'generation-2'
  Object.values(duplicate.components).forEach(coverage => { coverage.eventIds = [] })
  input.sources.push(duplicate)
  refreshManifest(input)
  failure(() => calculate(input), 'source_generation_mismatch')
  const snapshot = oneInvoice(), other = structuredClone(source(snapshot))
  other.sourceId = 'other-ledger'; other.originCommittedSequence = '19'
  other.authority = { ...other.authority, issuer: { ...other.authority.issuer,
    issuerId: '99999999-9999-4999-8999-999999999999' } }
  snapshot.sources.push(other)
  refreshManifest(snapshot)
  failure(() => calculate(snapshot), 'invalid_event_history')
})


test('missing association state cannot place a team obligation in an exact client view or imply zero', () => {
  const input = oneInvoice()
  input.population.clientFilter = { organizationId: input.organizationId, teamId: input.teamId,
    provider: 'deepcrm', authorityBindingId: '55555555-5555-4555-8555-555555555555',
    nativeObjectId: 'fictional-business-object', nativeRecordId: 'fictional-business-record' }
  input.events = input.events.filter(event => event.kind !== 'association')
  refreshManifest(input)
  const result = calculate(input)
  assert.equal(result.state, 'partial')
  assert.deepEqual(result.contributions, [])
  assert.deepEqual(result.reconciliation, { state: 'incomplete', currencies: null })
  assert.ok(result.exclusions.some(item => item.reason === 'association_unresolved'))
  for (const state of ['complete', 'complete_zero'] as const) {
    assert.equal(FinanceScheduleOutputSchema.safeParse({ ...result, state,
      reconciliation: { state: 'exact', currencies: [] } }).success, false)
  }
})

test('calendar refuses dates outside the supported CE range without losing the era', () => {
  failure(() => calendar.businessDateAt('0001-01-01T00:00:00.000Z', 'America/New_York'), 'calendar_unavailable')
  failure(() => calendar.businessDateAt('9999-12-31T23:59:59.999Z', 'Pacific/Kiritimati'), 'calendar_unavailable')
  assert.equal(calendar.businessDateAt('0001-01-01T00:00:00.000Z', 'UTC'), '0001-01-01')
  assert.equal(calendar.businessDateAt('0100-01-01T00:00:00.000Z', 'UTC'), '0100-01-01')
  assert.equal(calendar.businessDateAt('1582-10-10T00:00:00.000Z', 'UTC'), '1582-10-10')
  assert.equal(calendar.businessDateAt('9999-12-31T00:00:00.000Z', 'UTC'), '9999-12-31')
  const input = oneInvoice()
  input.scheduleAsOfInstant = '0001-01-01T00:00:00.000Z'
  input.calendar.timeZone = 'America/New_York'
  input.buckets = [{ id: 'day', start: '0001-12-31', end: '0002-01-01' }]
  failure(() => calculate(input), 'calendar_unavailable')
})
