import assert from 'node:assert/strict'
import test from 'node:test'

import type { ConnectedCalendarEvent } from '../src/calendar-connections.js'
import { linkSharedMeetings, shownEvents } from '../src/team-calendar-events.js'

/**
 * A meeting is on every guest's calendar (docs/standards/team-calendar.md →
 * "One meeting, several people"): a declined copy is nobody's busy time, a
 * person's two copies are one, and rows are told to hold the same meeting only
 * where both already show its title.
 */

const event = (overrides: Partial<ConnectedCalendarEvent>): ConnectedCalendarEvent => ({
  id: 'provider-id', title: 'Demo for Acme', start: '2026-11-23T10:00:00.000Z', end: '2026-11-23T11:00:00.000Z',
  allDay: false, status: 'confirmed', free: false, private: false, away: false, declined: false, guests: [],
  guestReplies: [], online: false,
  ...overrides,
})
const DEMO = 'demo@google.com\n2026-11-23T10:00:00.000Z'

test('a declined meeting is left out at every level, the owner\'s own included', () => {
  for (const mode of ['own', 'guests', 'everything', 'busy'] as const) {
    assert.deepEqual(shownEvents([event({ declined: true, meetingKey: DEMO })], mode), [], mode)
  }
})

test('the same meeting on two of a person\'s accounts is one event, and the copy not declined is kept', () => {
  const shown = shownEvents([
    event({ id: 'google-copy', meetingKey: DEMO, declined: true }),
    event({ id: 'outlook-copy', meetingKey: DEMO }),
    event({ id: 'second-outlook-copy', meetingKey: DEMO }),
  ], 'own')
  assert.deepEqual(shown.map((entry) => entry.event.id), ['outlook-copy'])
})

test('each occurrence of a repeating meeting is its own meeting', () => {
  const shown = shownEvents([
    event({ id: 'monday', meetingKey: 'standup@google.com\n2026-11-23T09:00:00.000Z',
      start: '2026-11-23T09:00:00.000Z', end: '2026-11-23T09:15:00.000Z' }),
    event({ id: 'tuesday', meetingKey: 'standup@google.com\n2026-11-24T09:00:00.000Z',
      start: '2026-11-24T09:00:00.000Z', end: '2026-11-24T09:15:00.000Z' }),
  ], 'own')
  assert.equal(shown.length, 2)
})

test('rows that both show the title are told they hold one meeting; the provider\'s name never leaves', () => {
  const rows = [
    shownEvents([event({ meetingKey: DEMO, guests: ['petr@example.test'] })], 'own'),
    shownEvents([event({ meetingKey: DEMO }), event({ title: 'Alone', start: '2026-11-23T13:00:00.000Z',
      end: '2026-11-23T14:00:00.000Z', meetingKey: 'alone@google.com\n2026-11-23T13:00:00.000Z' })], 'everything'),
    shownEvents([event({ meetingKey: DEMO })], 'guests'),
  ]
  const linked = linkSharedMeetings(rows)
  assert.deepEqual(linked.map((row) => row.map((entry) => entry.meeting)), [['m1'], ['m1', undefined], ['m1']])
  assert.ok(!JSON.stringify(linked).includes('demo@google.com'), 'the meeting\'s name at the provider is not sent')
  assert.ok(linked.flat().every((entry) => !('meetingKey' in entry)))
})

test('a busy block is never linked: its owner withheld the title, and the other row may show no guests', () => {
  const rows = [
    shownEvents([event({ meetingKey: DEMO })], 'everything'),
    shownEvents([event({ meetingKey: DEMO })], 'busy'),
    // Private at the provider is a block too, whatever its owner shows of the rest.
    shownEvents([event({ meetingKey: DEMO, private: true })], 'guests'),
  ]
  const linked = linkSharedMeetings(rows)
  assert.ok(linked.flat().every((entry) => entry.meeting === undefined), 'one titled row links to nothing')
  assert.equal(linked[1]![0]!.title, undefined)
  assert.equal(linked[2]![0]!.title, undefined)
})

test('who answered what goes with who is in it, and online with the title', () => {
  const meeting = event({ guests: ['a@example.test', 'b@example.test'], guestReplies: ['accepted', 'declined'], online: true })
  assert.deepEqual(shownEvents([meeting], 'guests')[0]!.event, {
    id: 'e0', start: meeting.start, end: meeting.end, allDay: false, title: 'Demo for Acme', online: true,
    guests: ['a@example.test', 'b@example.test'], guestReplies: ['accepted', 'declined'],
  })
  // Titles and places: online is part of the place; who is in it, and what they answered, is not.
  assert.deepEqual(shownEvents([meeting], 'everything')[0]!.event, {
    id: 'e0', start: meeting.start, end: meeting.end, allDay: false, title: 'Demo for Acme', online: true })
  // Only busy: the time, and nothing else.
  assert.deepEqual(shownEvents([meeting], 'busy')[0]!.event, { id: 'e0', start: meeting.start, end: meeting.end, allDay: false })
})

test('a meeting only one row holds carries no link', () => {
  const linked = linkSharedMeetings([shownEvents([event({ meetingKey: DEMO })], 'own'), []])
  assert.equal(linked[0]![0]!.meeting, undefined)
})
