import assert from 'node:assert/strict'
import test from 'node:test'

import { calendarShiftPush } from '../src/control/calendar-shift-push.js'

const USER_ID = '00000000-0000-4000-8000-000000000002'

/** Everybody's clock is London's; the news is of a removed event, so nothing else is read. */
const prisma = {
  scopedSetting: { findMany: async () => [
    { scope: 'user', userId: USER_ID, value: 'Europe/London', locked: false, updatedAt: new Date() },
  ] },
  nessieCalendarEvent: { findFirst: async () => null },
} as unknown as Parameters<typeof calendarShiftPush>[0]

const pushOf = (times: { start: string; end: string; allDay: boolean }) => calendarShiftPush(prisma, {
  id: 'alert-1', organizationId: 'organization-1', userId: USER_ID, nessieCalendarEventId: null,
  metadata: { teamId: 'team-1', reason: 'removed', count: 1, title: 'Stocktaking', ...times },
})

test('a push names the reader’s own day for whole days written in Prague, and the hour of what has one', async () => {
  // Monday and Tuesday in Prague begin at eleven on Sunday evening in London.
  const whole = await pushOf({ start: '2026-12-27T23:00:00.000Z', end: '2026-12-29T23:00:00.000Z', allDay: true })
  assert.match(String(whole?.copyValuesFor('en-GB').when), /^Mon,? 28 Dec$/u)
  assert.equal(whole?.url, '/calendar?tab=mine&view=week&day=2026-12-28')
  const evening = await pushOf({ start: '2026-12-27T23:00:00.000Z', end: '2026-12-28T05:00:00.000Z', allDay: false })
  assert.match(String(evening?.copyValuesFor('en-GB').when), /^Sun,? 27 Dec,? (?:at )?23:00$/u)
  assert.equal(evening?.url, '/calendar?tab=mine&view=week&day=2026-12-27')
})
