import assert from 'node:assert/strict'
import test from 'node:test'

import { AgentTriggerRecordSchema } from '../agent-trigger-records.js'
import {
  ArrivalWatchSchema,
  arrivalWatchState,
  isEmailWatchSender,
  isSlackWatchSender,
  readArrivalWatch,
} from '../arrival-watches.js'

const until = '2027-01-16T10:00:00.000Z'
const watch = ArrivalWatchSchema.parse({ version: 1, source: 'email', label: 'Montage DDR5 replies', until })

test('a watch defaults to one wake and refuses keys it does not know', () => {
  assert.equal(watch.repeat, false)
  assert.equal(ArrivalWatchSchema.safeParse({ ...watch, extra: true }).success, false)
  assert.equal(ArrivalWatchSchema.safeParse({ ...watch, label: '   ' }).success, false)
  assert.equal(ArrivalWatchSchema.safeParse({ ...watch, source: 'teams' }).success, false)
})

test('a trigger is a watch only while its watch reads', () => {
  assert.equal(readArrivalWatch({ events: ['comms.email.received'] }), null)
  assert.equal(readArrivalWatch(null), null)
  assert.equal(readArrivalWatch({ watch: { version: 2 } }), null)
  assert.deepEqual(readArrivalWatch({ watch }), watch)
})

test('senders are addresses or domains for email and member IDs for Slack', () => {
  for (const sender of ['ana@example.com', '@example.com', 'sales.team@montage-tech.cn']) {
    assert.equal(isEmailWatchSender(sender), true, sender)
  }
  for (const sender of ['ana', 'example.com', 'ana@localhost', 'ana @example.com']) {
    assert.equal(isEmailWatchSender(sender), false, sender)
  }
  assert.equal(isSlackWatchSender('U012AB3CD'), true)
  assert.equal(isSlackWatchSender('W012AB3CD'), true)
  assert.equal(isSlackWatchSender('ana'), false)
  assert.equal(isSlackWatchSender('u012ab3cd'), false)
})

test('the state is derived: arrived once delivered, ended when off, stopped or past its date', () => {
  const before = new Date('2027-01-10T00:00:00.000Z')
  const after = new Date('2027-01-17T00:00:00.000Z')
  assert.equal(arrivalWatchState({ watch, enabled: true, delivered: false, now: before }), 'watching')
  assert.equal(arrivalWatchState({ watch, enabled: true, delivered: true, now: before }), 'arrived')
  assert.equal(arrivalWatchState({ watch, enabled: false, delivered: true, now: after }), 'arrived',
    'an answered one-shot watch stays arrived after the sweep switches it off')
  assert.equal(arrivalWatchState({ watch, enabled: false, delivered: false, now: before }), 'ended')
  assert.equal(arrivalWatchState({ watch: { ...watch, endedAt: until }, enabled: true, delivered: false, now: before }),
    'ended')
  assert.equal(arrivalWatchState({ watch, enabled: true, delivered: false, now: after }), 'ended')
  const repeating = { ...watch, repeat: true }
  assert.equal(arrivalWatchState({ watch: repeating, enabled: true, delivered: true, now: before }), 'watching',
    'a repeating watch keeps watching after a match')
  assert.equal(arrivalWatchState({ watch: repeating, enabled: true, delivered: true, now: after }), 'ended')
})

test('the trigger record carries a watch state only from the known set', () => {
  const record = {
    id: '4f7d1c00-0e64-4d10-a517-0d0b69c1d010', type: 'event', status: 'active', visibility: 'private',
    enabled: true, config: {}, createdAt: until, updatedAt: until,
  }
  assert.equal(AgentTriggerRecordSchema.safeParse({ ...record, watchState: 'arrived' }).success, true)
  assert.equal(AgentTriggerRecordSchema.safeParse({ ...record, watchState: 'snoozed' }).success, false)
})
