import test from 'node:test'
import assert from 'node:assert/strict'
import { type FinanceScheduleInput, FinanceScheduleOutputSchema } from '@nessie/schemas/finance-schedule'
import { calculateFinanceSchedule, getFinanceScheduleCapability } from '../src/services/finance-schedule/index.js'
import { calendar, failure, oneInvoice, oracle, payment, principal, refreshManifest } from './finance-schedule.fixture.js'

const calculate = (input: FinanceScheduleInput) => calculateFinanceSchedule(input, calendar)
test('fixed A–E oracle reconciles GBP 320 and EUR 100 without mixing currencies', () => {
  const input = oracle(), before = JSON.stringify(input), result = calculate(input)
  assert.equal(result.state, 'complete')
  assert.equal(result.businessDate, '2026-11-07')
  assert.equal(result.reconciliation.state, 'exact')
  if (result.reconciliation.state !== 'exact') return
  const [eur, gbp] = result.reconciliation.currencies
  assert.equal(eur?.outstanding.amount, '100.00')
  assert.deepEqual(eur?.buckets.map(bucket => bucket.amount.amount), ['100.00', '0.00'])
  assert.equal(gbp?.outstanding.amount, '320.00')
  assert.deepEqual(gbp?.buckets.map(bucket => bucket.amount.amount), ['50.00', '200.00'])
  assert.equal(gbp?.overdue.amount, '30.00')
  assert.equal(gbp?.unplaced.amount, '40.00')
  assert.equal(result.contributions[0]?.outstanding?.amount, '50.00')
  assert.match(result.inputDigest, /^sha256:[a-f0-9]{64}$/)
  assert.deepEqual(calculate(input), result)
  assert.deepEqual(JSON.parse(JSON.stringify(result)), FinanceScheduleOutputSchema.parse(result))
  assert.equal(JSON.stringify(input), before)
})
test('GBP 100 overdue, GBP 40 disputed, payment 20 undisputed partitions 40 and 40', () => {
  const input = oneInvoice()
  principal(input).gross.amount = '100'
  principal(input).dueDate = '2026-11-06'
  const dispute = input.events.find(event => event.kind === 'dispute')
  assert.ok(dispute?.kind === 'dispute')
  dispute.disputedGross.amount = '40'
  payment(input)
  const result = calculate(input), contribution = result.contributions[0]
  assert.equal(result.state, 'complete')
  assert.equal(contribution?.outstanding?.amount, '80.00')
  assert.equal(contribution?.partition?.overdue.amount, '40.00')
  assert.equal(contribution?.partition?.disputed.amount, '40.00')
  assert.equal(contribution?.dateStatus, 'overdue')
})
test('unknown allocation dispute split leaves the whole outstanding unresolved', () => {
  const input = oneInvoice()
  const dispute = input.events.find(event => event.kind === 'dispute')
  assert.ok(dispute)
  dispute.disputedGross.amount = '40'
  payment(input, { disputedReduction: null })
  const result = calculate(input), contribution = result.contributions[0]
  assert.equal(result.state, 'partial')
  assert.equal(contribution?.state, 'unresolved_partition')
  assert.equal(contribution?.outstanding?.amount, '100.00')
  assert.equal(contribution?.partition?.unresolved.amount, '100.00')
  assert.equal(contribution?.partition?.disputed.amount, '0.00')
  assert.equal(contribution?.partition?.buckets[0]?.amount.amount, '0.00')
})
test('missing splits still yield exact ageing when complete amounts force the remaining partition', () => {
  for (const [disputedGross, paymentAmount, state, overdue, disputed] of [
    ['0', '20', 'complete', '100.00', '0.00'],
    ['120', '20', 'complete', '0.00', '100.00'],
    ['40', '120', 'complete_zero', '0.00', '0.00'],
  ] as const) {
    const input = oneInvoice()
    principal(input).dueDate = '2026-11-06'
    const dispute = input.events.find(event => event.kind === 'dispute')
    assert.ok(dispute)
    dispute.disputedGross.amount = disputedGross
    payment(input, { amount: { currency: 'GBP', amount: paymentAmount }, disputedReduction: null })
    const result = calculate(input), contribution = result.contributions[0]
    assert.equal(result.state, state)
    assert.equal(contribution?.state, 'exact')
    assert.equal(contribution.partition?.overdue.amount, overdue)
    assert.equal(contribution.partition?.disputed.amount, disputed)
    assert.equal(contribution.partition?.unresolved.amount, '0.00')
  }
})
test('negative, overallocated, wrong-currency and impossible dispute components refuse', () => {
  for (const amount of ['-1', '121']) {
    const input = oneInvoice()
    payment(input, { amount: { currency: 'GBP', amount } })
    failure(() => calculate(input), 'invalid_financial_components')
  }
  const input = oneInvoice()
  payment(input, { amount: { currency: 'EUR', amount: '20' } })
  failure(() => calculate(input), 'invalid_financial_components')
  const negative = oneInvoice()
  principal(negative).gross.amount = '-1'
  failure(() => calculate(negative), 'invalid_financial_components')
  const split = oneInvoice()
  payment(split, { disputedReduction: { currency: 'GBP', amount: '1' } })
  failure(() => calculate(split), 'invalid_financial_components')
})
test('a versioned reversal deactivates exactly one allocation and preserves the exclusion manifest', () => {
  const input = oneInvoice(), original = payment(input)
  payment(input, { ...original, eventId: 'reversal', version: 2, action: 'reverse',
    reversesEventId: original.eventId, committedSequence: '11' })
  const result = calculate(input)
  assert.equal(result.contributions[0]?.outstanding?.amount, '120.00')
  assert.ok(result.exclusions.some(item => item.reason === 'reversed_allocation' && item.eventId === original.eventId))
  payment(input, { ...original, eventId: 'double-reversal', version: 3, action: 'reverse',
    reversesEventId: original.eventId, committedSequence: '12' })
  failure(() => calculate(input), 'invalid_event_history')
})
test('drafts, voids and evidence-only records do not create obligations', () => {
  for (const status of ['draft', 'void', 'evidence_only'] as const) {
    const input = oneInvoice()
    principal(input).status = status
    const result = calculate(input)
    assert.equal(result.state, 'complete_zero')
    assert.deepEqual(result.contributions, [])
    assert.ok(result.exclusions.some(item => item.reason === status))
  }
})
test('canonical economic mirrors refuse, even with distinct local IDs and configuration revisions', () => {
  const input = oneInvoice(), original = input.documents[0]
  assert.ok(original)
  input.documents.push({ ...original, documentId: 'mirror', authority: { ...original.authority,
    issuer: { ...original.authority.issuer, configurationVersion: 2 } } })
  refreshManifest(input)
  failure(() => calculate(input), 'duplicate_economic_identity')
})
test('an explicit scenario changes date placement without changing observed input or contractual date', () => {
  const input = oneInvoice(), observed = calculate(input), originalEvents = JSON.stringify(input.events)
  input.scenario = { scenarioId: 'scenario-1', version: 1, authorSubject: 'fictional-author',
    authoredAt: '2026-11-08T00:00:00.000Z',
    assumptions: [{ documentId: 'A', principalVersion: 1, expectedDate: '2026-11-17' }] }
  const scenario = calculate(input)
  assert.equal(scenario.target, 'assumed_receivables')
  assert.equal(scenario.contributions[0]?.contractualDueDate, '2026-11-10')
  assert.equal(scenario.contributions[0]?.scheduleDate, '2026-11-17')
  assert.equal(scenario.contributions[0]?.partition?.buckets[1]?.amount.amount, '120.00')
  assert.equal(JSON.stringify(input.events), originalEvents)
  assert.notEqual(scenario.inputDigest, observed.inputDigest)
  input.scenario = null
  assert.deepEqual(calculate(input), observed)
})
test('scenario references are exact and unsupported capability outputs stay unavailable', () => {
  const input = oneInvoice()
  input.scenario = { scenarioId: 'scenario-1', version: 1, authorSubject: 'fictional-author',
    authoredAt: '2026-11-08T00:00:00.000Z',
    assumptions: [{ documentId: 'A', principalVersion: 2, expectedDate: '2026-11-17' }] }
  failure(() => calculate(input), 'invalid_scenario')
  for (const capability of ['learned_collection_date', 'learned_risk', 'commercial_pipeline', 'cash_amount_prediction'] as const) {
    assert.equal(getFinanceScheduleCapability(capability), 'unsupported')
  }
  assert.equal(getFinanceScheduleCapability('fx_reporting'), 'unavailable')
  assert.equal(getFinanceScheduleCapability('contractual_receivables'), 'calculation_only')
})

test('issued principal cannot be edited under the linked-credit policy; aggregate range is bounded', () => {
  const input = oneInvoice(), original = principal(input)
  input.events.push({ ...original, eventId: 'edited-issued', version: 2, gross: { currency: 'GBP', amount: '100' } })
  refreshManifest(input)
  failure(() => calculate(input), 'invalid_financial_components')
  const large = oracle()
  for (const event of large.events) {
    if (event.kind === 'principal' && event.gross.currency === 'GBP') event.gross.amount = '999999999999999999.99'
  }
  failure(() => calculate(large), 'amount_out_of_range')
})
test('output contract rejects false completeness and corrupted currency reconciliation', () => {
  const result = calculate(oracle())
  assert.equal(FinanceScheduleOutputSchema.safeParse({ ...result, state: 'complete_zero' }).success, false)
  const changed = structuredClone(result)
  if (changed.reconciliation.state === 'exact' && changed.reconciliation.currencies[0]) {
    changed.reconciliation.currencies[0].outstanding.amount = '99.00'
  }
  assert.equal(FinanceScheduleOutputSchema.safeParse(changed).success, false)
  const partial = oracle()
  const first = partial.sources[0]; assert.ok(first)
  first.components.payment.state = 'partial'
  const incomplete = calculate(partial)
  assert.equal(FinanceScheduleOutputSchema.safeParse({ ...incomplete, state: 'complete' }).success, false)
})

const twoInvoices = () => {
  const input = oneInvoice(), original = input.documents[0]
  assert.ok(original)
  input.documents.push({ ...original, documentId: 'second', canonicalDocumentId: 'second', sourceDocumentId: 'second' })
  input.events.push(...input.events.map(event => ({ ...event, documentId: 'second', eventId: 'second-' + event.eventId })))
  return refreshManifest(input)
}
test('an allocation identity has one immutable destination, while distinct allocations may share a receipt', () => {
  for (const kind of ['payment', 'credit'] as const) {
    const input = twoInvoices(), original = payment(input)
    if (kind === 'credit') {
      input.events = input.events.filter(event => event.eventId !== original.eventId)
      input.events.push({ ...original, kind: 'credit' })
    }
    input.events.push({ ...original, kind, eventId: 'other-destination', documentId: 'second' })
    refreshManifest(input)
    failure(() => calculate(input), 'invalid_event_history')
  }
  const valid = twoInvoices()
  payment(valid)
  payment(valid, { eventId: 'second-payment', allocationId: 'second-allocation', documentId: 'second' })
  const result = calculate(valid)
  assert.equal(result.state, 'complete')
  assert.equal(result.reconciliation.state === 'exact' && result.reconciliation.currencies[0]?.outstanding.amount, '200.00')
})
test('an allocation reversal cannot move its original destination to another document', () => {
  const input = twoInvoices(), original = payment(input)
  payment(input, { ...original, eventId: 'moved-reversal', documentId: 'second', version: 2,
    action: 'reverse', reversesEventId: original.eventId, committedSequence: '11' })
  failure(() => calculate(input), 'invalid_event_history')
})
