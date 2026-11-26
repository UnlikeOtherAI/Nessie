import test from 'node:test'
import assert from 'node:assert/strict'
import { FinanceScheduleDateSchema, FinanceScheduleInstantSchema, FinanceScheduleEventSchema,
  FinanceScheduleInputSchema, FinanceScheduleCapabilitySchema } from '../finance-schedule.js'

test('calendar dates reject overflow, noncanonical values and invalid Gregorian leap dates', () => {
  for (const date of ['2026-11-07', '2024-02-29', '2000-02-29', '0001-01-01']) {
    assert.equal(FinanceScheduleDateSchema.safeParse(date).success, true)
  }
  for (const date of ['2026-02-29', '1900-02-29', '2026-04-31', '0000-01-01', '2026-00-10',
    '2026-13-01', '2026-11-00', '2026-11-32', '2026-1-07', '2026-11-07T00:00:00Z', '2026-11-07\n']) {
    assert.equal(FinanceScheduleDateSchema.safeParse(date).success, false, date)
  }
})
test('cutoffs require exact canonical UTC millisecond instants', () => {
  assert.equal(FinanceScheduleInstantSchema.safeParse('2026-11-07T15:00:00.000Z').success, true)
  for (const instant of ['2026-11-07T15:00:00Z', '2026-11-07T15:00:00.000+00:00',
    '2026-11-07T24:00:00.000Z', '2026-02-29T00:00:00.000Z', '2026-11-07T15:00:60.000Z',
    '2026-11-07T15:00:00.000Z\n']) assert.equal(FinanceScheduleInstantSchema.safeParse(instant).success, false)
})
const event = { kind: 'principal', eventId: 'e', documentId: 'd', version: 1, sourceId: 's', generation: 'g',
  effectiveAt: '2026-11-01T00:00:00.000Z', knownAt: '2026-11-01T00:00:00.000Z', committedSequence: '1',
  sourceDocumentVersion: 'source-v1', status: 'issued', gross: { currency: 'GBP', amount: '120' }, dueDate: '2026-11-10' }
test('financial event contracts reject CRM observations, lifecycle, pipeline and learned outputs', () => {
  assert.equal(FinanceScheduleEventSchema.safeParse(event).success, true)
  for (const extra of [{ current_turnover: '100' }, { lifecycle: 'customer' }, { collectionDate: '2026-11-17' },
    { riskScore: 0.2 }, { pipeline: [] }, { customerName: 'Fictional name' }, { correctedGross: '100' }]) {
    assert.equal(FinanceScheduleEventSchema.safeParse({ ...event, ...extra }).success, false)
  }
  assert.equal(FinanceScheduleEventSchema.safeParse({ ...event, gross: { currency: 'GBP', amount: 120 } }).success, false)
  assert.equal(FinanceScheduleInputSchema.safeParse({ target: 'commercial_pipeline' }).success, false)
})
test('capability requests are typed structural values and do not interpret user language', () => {
  for (const value of ['contractual_receivables', 'learned_collection_date', 'learned_risk', 'commercial_pipeline']) {
    assert.equal(FinanceScheduleCapabilitySchema.safeParse(value).success, true)
  }
  assert.equal(FinanceScheduleCapabilitySchema.safeParse('guess when someone might pay').success, false)
})
