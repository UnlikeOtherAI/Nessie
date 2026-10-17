import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  nextSubscriberAlertSlot,
  subscriberAlertWindowOpen,
  subscriberLocalMinute,
  subscriberNotificationMode,
} from './subscriber-alert-time.js'

const zone = 'Europe/London'

test('subscriber agent message is due on weekdays; Friday and weekend activity rolls to Monday', () => {
  for (const day of ['2026-10-16T00:01:00Z', '2026-10-17T06:59:00Z',
    '2026-10-18T07:01:00Z']) {
    const due = nextSubscriberAlertSlot(new Date(day), zone, 'notification', day)
    assert.equal(due.toISOString(), '2026-10-18T23:00:00.000Z') // Monday 00:00 BST
  }
  const thursday = nextSubscriberAlertSlot(new Date('2026-10-15T20:00:00Z'), zone,
    'notification', 'thursday')
  assert.equal(thursday.toISOString(), '2026-10-15T23:00:00.000Z') // Friday 00:00 BST
  assert.equal(subscriberAlertWindowOpen(new Date('2026-10-17T11:00:00Z'), zone, 'notification'), false)
  const mondayOvernight = new Date('2026-10-19T04:00:00Z')
  assert.equal(subscriberNotificationMode(mondayOvernight, zone, false), 'hold')
  assert.equal(subscriberNotificationMode(mondayOvernight, zone, true), 'silent')
  assert.equal(subscriberNotificationMode(new Date('2026-10-19T06:00:00Z'), zone, false), 'normal')
  assert.equal(subscriberAlertWindowOpen(new Date('2026-10-19T06:00:00Z'), zone, 'notification'), true)
  assert.equal(subscriberAlertWindowOpen(new Date('2026-10-19T06:01:00Z'), zone, 'notification'), false)
  assert.equal(subscriberNotificationMode(new Date('2026-10-19T13:00:00Z'), zone, true), 'hold')
  assert.equal(subscriberNotificationMode(new Date('2026-10-17T04:00:00Z'), zone, true), 'hold')
})

test('spring DST gap and autumn repeated hour still yield exactly one eligible email slot', () => {
  const spring = nextSubscriberAlertSlot(new Date('2026-03-28T20:00:00Z'), zone,
    'email', 'spring')
  const autumn = nextSubscriberAlertSlot(new Date('2026-10-24T20:00:00Z'), zone,
    'email', 'autumn')
  for (const chosen of [spring, autumn]) {
    const local = subscriberLocalMinute(chosen, zone)
    assert.ok(local.hour >= 1 && local.hour < 4)
    assert.equal(local.minute % 5, 0)
  }
  assert.equal(subscriberLocalMinute(spring, zone).day, 29)
  assert.equal(subscriberLocalMinute(autumn, zone).day, 25)
})

test('an email job after local 04:00 has no send permission and moves into the next window', () => {
  const now = new Date('2026-10-17T03:01:00Z') // 04:01 in London
  assert.equal(subscriberAlertWindowOpen(now, zone, 'email'), false)
  const next = nextSubscriberAlertSlot(now, zone, 'email', 'deferred')
  assert.equal(subscriberLocalMinute(next, zone).day, 18)
  assert.ok(subscriberAlertWindowOpen(next, zone, 'email'))
})
