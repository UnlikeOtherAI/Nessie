import assert from 'node:assert/strict'
import test from 'node:test'

import {
  formatDelta,
  formatWait,
  pageOf,
  readDashboardRange,
  readDashboardTab,
  readMemberStatus,
  readPage,
  sortTeamMembers,
  trendDelta,
} from '../src/components/features/comms/dashboard/dashboard-format.js'
import { inboxQueuePath } from '../src/components/features/comms/dashboard/InboxCard.js'

test('dashboard URL state degrades to its defaults', () => {
  assert.equal(readDashboardRange(null), 14)
  assert.equal(readDashboardRange('30'), 30)
  assert.equal(readDashboardRange('9'), 14)
  assert.equal(readDashboardTab('assigned'), 'assigned')
  assert.equal(readDashboardTab('closed'), 'open')
  assert.equal(readMemberStatus('away'), 'away')
  assert.equal(readMemberStatus('busy'), '')
  assert.equal(readPage('3'), 3)
  assert.equal(readPage('0'), 1)
  assert.equal(readPage('two'), 1)
})

test('a wait reads as days, hours and minutes', () => {
  const now = Date.parse('2026-09-28T12:00:00Z')
  assert.equal(formatWait('2026-04-29T01:55:00Z', now, 'en-GB'), '152d 10h 5m')
  assert.equal(formatWait('2026-09-28T09:30:00Z', now, 'en-GB'), '2h 30m')
  assert.equal(formatWait('2026-09-28T11:59:40Z', now, 'en-GB'), '0m')
})

test('the delta badge compares with the preceding period and says nothing over zero', () => {
  assert.equal(trendDelta(154, 550), (154 - 550) / 550)
  assert.equal(formatDelta(-0.72, 'en-GB'), '-72.00%')
  assert.equal(formatDelta(0.125, 'en-GB'), '+12.50%')
  assert.equal(trendDelta(4, 0), null)
})

test('team members sort online, away, offline, then by open work, then by name', () => {
  const states: Record<string, 'online' | 'away' | 'offline'> = {
    a: 'offline', b: 'online', c: 'away', d: 'online', e: 'online',
  }
  const sorted = sortTeamMembers([
    { label: 'Anna', openAssigned: 9, id: 'a' },
    { label: 'Ben', openAssigned: 1, id: 'b' },
    { label: 'Cleo', openAssigned: 4, id: 'c' },
    { label: 'Dora', openAssigned: 3, id: 'd' },
    { label: 'Adam', openAssigned: 3, id: 'e' },
  ], (member) => states[member.id]!, 'en-GB')
  assert.deepEqual(sorted.map((member) => member.label), ['Adam', 'Dora', 'Ben', 'Cleo', 'Anna'])
})

test('pages are five rows and a page past the end shows the last one', () => {
  const items = Array.from({ length: 12 }, (_, index) => index)
  assert.deepEqual(pageOf(items, 1), { rows: [0, 1, 2, 3, 4], page: 1, pageCount: 3 })
  assert.deepEqual(pageOf(items, 9), { rows: [10, 11], page: 3, pageCount: 3 })
  assert.deepEqual(pageOf([], 1), { rows: [], page: 1, pageCount: 1 })
})

test('each Inbox tab opens exactly its open queue, inside the chosen team', () => {
  assert.equal(inboxQueuePath('open', ''), '/comms/inbox?view=all')
  assert.equal(inboxQueuePath('assigned', ''), '/comms/inbox?view=assigned')
  assert.equal(inboxQueuePath('unassigned', 't1'), '/comms/inbox?view=unassigned&team=t1')
})

test('unavailable canonical labels can sort without changing identity DTOs', () => {
  const members = [{ label: null, openAssigned: 0, id: 'one' },
    { label: null, openAssigned: 0, id: 'two' }, { label: 'Alex', openAssigned: 0, id: 'three' }]
  const sorted = sortTeamMembers(members, () => 'offline', 'en-GB')
  assert.equal(sorted.length, 3)
  assert.deepEqual(sorted.filter(member => member.label === null).map(member => member.id).sort(), ['one', 'two'])
  assert.equal(members[0]?.label, null)
})
