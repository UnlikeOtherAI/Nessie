import assert from 'node:assert/strict'
import test from 'node:test'

import { defaultWorkingHours, type TeamCalendarPerson } from '@nessie/schemas'

import {
  createTeamCalendarCapabilities, type TeamCalendarSnapshot,
} from '../src/components/features/team-calendar/team-calendar-site-agent'

/**
 * The Calendar's page tools (WebMCP): they read what the page drew and call
 * its own handlers, by references an inspection mints and the next change of
 * the page ends. docs/testing/site-agent-capabilities.md.
 */

const JANA = '11111111-1111-4111-8111-111111111111'
const PETR = '22222222-2222-4222-8222-222222222222'
const EVA = '33333333-3333-4333-8333-333333333333'

const person = (
  userId: string, displayName: string, overrides: Partial<TeamCalendarPerson> = {},
): TeamCalendarPerson => ({
  userId, displayName, self: userId === JANA, sharing: 'everything', colour: null, calendar: 'connected',
  events: [], workingHours: defaultWorkingHours('Europe/Prague'), timeOff: [], ...overrides,
})
const demo = { id: 'e0', start: '2026-11-23T10:00:00.000Z', end: '2026-11-23T11:00:00.000Z', allDay: false,
  title: 'Demo for Acme', meeting: 'm1' }

const snapshotOf = (overrides: Partial<TeamCalendarSnapshot> = {}): TeamCalendarSnapshot => {
  const people = [
    person(JANA, 'Jana', { events: [{ ...demo, id: 'google-id', guests: ['client@acme.test'] }] }),
    person(PETR, 'Petr', { events: [demo, { id: 'e1', start: '2026-11-23T13:00:00.000Z', end: '2026-11-23T14:00:00.000Z', allDay: false }] }),
    person(EVA, 'Eva', { calendar: 'hidden', sharing: 'nothing',
      timeOff: [{ start: '2026-11-23T00:00:00.000Z', end: '2026-11-24T00:00:00.000Z' }] }),
  ]
  return {
    view: 'day', from: new Date('2026-11-23T00:00:00.000Z'), to: new Date('2026-11-24T00:00:00.000Z'),
    meetingMinutes: 60, everyone: true,
    roster: people.map(({ userId, displayName, self, colour }) => ({ userId, displayName, self, colour })),
    people,
    free: { slots: [{ start: new Date('2026-11-23T14:00:00.000Z'), end: new Date('2026-11-23T16:00:00.000Z') }],
      checked: [JANA, PETR], unknown: [EVA] },
    nameOf: (shown) => (shown.self ? 'You' : shown.displayName ?? ''),
    calendars: [{ id: 'calendar-id', kind: 'team', name: 'Holidays', projectId: null, mine: false, canChange: true,
      events: [{ id: 'event-id', calendarId: 'calendar-id', title: 'Kick-off', start: '2026-11-23T09:00:00.000Z',
        end: '2026-11-23T09:30:00.000Z', allDay: false, away: false, everyone: false, attendees: [PETR] }] }],
    calendarId: null,
    ...overrides,
  }
}

type Inspection = {
  status: string
  team: { ref: string; name: string; you: boolean; onScreen: boolean }[]
  people: { ref: string; name: string; calendar: string; events: Record<string, unknown>[]; timeOff: unknown[] }[]
  freeForAll: { times: { ref: string; start: string; end: string }[]; counted: number; notCounted: number }
  calendars: { ref: string; shownAlone?: boolean }[]
}

const fixture = (initial: TeamCalendarSnapshot | null = snapshotOf()) => {
  let shown = initial
  const shows: unknown[] = []
  const opened: { start: Date; end: Date }[] = []
  const tools = createTeamCalendarCapabilities({
    snapshot: () => shown, show: (change) => { shows.push(change) }, openFreeTime: (slot) => { opened.push(slot) },
  })
  const run = (name: string, input: Record<string, unknown> = {}) => {
    const tool = tools.find((candidate) => candidate.name === name)!
    return tool.execute(input, { signal: new AbortController().signal }) as Record<string, unknown>
  }
  return { tools, run, shows, opened, inspect: () => run('calendar_inspect') as unknown as Inspection,
    change: (next: TeamCalendarSnapshot | null) => { shown = next } }
}

test('three tools: one reads, and none claims to send or save anything', () => {
  const { tools } = fixture()
  assert.deepEqual(tools.map((tool) => [tool.name, tool.annotations?.readOnlyHint]), [
    ['calendar_inspect', true], ['calendar_show', false], ['calendar_open_free_time', false],
  ])
  assert.ok(tools.every((tool) => tool.annotations?.untrustedContentHint === true), 'titles and names are people\'s own words')
})

test('an inspection reads what the grid draws, by references and never by user id', () => {
  const f = fixture()
  const seen = f.inspect()
  assert.equal(seen.status, 'observed')
  assert.deepEqual(seen.team.map((entry) => [entry.name, entry.you, entry.onScreen]),
    [['You', true, true], ['Petr', false, true], ['Eva', false, true]])
  assert.deepEqual(seen.people[0]!.events, [{ start: demo.start, end: demo.end, allDay: false, kind: 'busy',
    title: 'Demo for Acme', guests: ['client@acme.test'], meeting: 'm1' }])
  // Petr's second event is a busy block: its time, and nothing a block does not carry.
  assert.deepEqual(seen.people[1]!.events[1], { start: '2026-11-23T13:00:00.000Z', end: '2026-11-23T14:00:00.000Z',
    allDay: false, kind: 'busy' })
  assert.equal(seen.people[1]!.events[0]!.meeting, 'm1', 'one meeting on two rows is told as one')
  assert.equal(seen.people[2]!.calendar, 'hidden')
  assert.equal(seen.people[2]!.timeOff.length, 1, 'time off is told whatever the calendar shows')
  assert.deepEqual([seen.freeForAll.counted, seen.freeForAll.notCounted], [2, 1])
  const { ref: calendarRef, ...calendar } = seen.calendars[0]!
  assert.equal(typeof calendarRef, 'string')
  assert.deepEqual([calendar], [{ kind: 'team', name: 'Holidays', canChange: true, events: [{ title: 'Kick-off',
    start: '2026-11-23T09:00:00.000Z', end: '2026-11-23T09:30:00.000Z', allDay: false, away: false, people: ['Petr'] }] }],
  'a calendar kept in Nessie is read with who each event names, by name')
  const text = JSON.stringify(seen)
  for (const id of [JANA, PETR, EVA, 'google-id', 'calendar-id', 'event-id']) {
    assert.equal(text.includes(id), false, 'no user, provider, calendar or event id leaves')
  }
  assert.equal(seen.people[0]!.ref, seen.team[0]!.ref, 'a person keeps one reference in the answer')
})

test('one calendar is shown alone by its inspected reference, and null shows them all again', () => {
  const f = fixture()
  const seen = f.inspect()
  assert.deepEqual(f.run('calendar_show', { calendar: seen.calendars[0]!.ref }), { status: 'dispatched' })
  assert.deepEqual(f.shows, [{ calendar: 'calendar-id' }])
  // The page says which calendar it is narrowed to, by the reference that calendar has now.
  f.change(snapshotOf({ calendarId: 'calendar-id' }))
  const narrowed = f.inspect()
  assert.equal(narrowed.calendars[0]!.shownAlone, true)
  assert.equal(JSON.stringify(narrowed).includes('calendar-id'), false, 'the calendar id never leaves')
  assert.deepEqual(f.run('calendar_show', { calendar: null }), { status: 'dispatched' })
  assert.deepEqual(f.shows[1], { calendar: null })
  // A person's reference is not a calendar's, and an invented one is nobody's.
  const again = f.inspect()
  for (const calendar of [again.team[0]!.ref, 'calendar-id', 7]) {
    assert.deepEqual(f.run('calendar_show', { calendar }),
      { status: 'failed', error: 'current_calendar_reference_required' })
  }
})

test('showing people takes inspected references, in one change of the page', () => {
  const f = fixture()
  const seen = f.inspect()
  assert.deepEqual(f.run('calendar_show', { people: [seen.team[1]!.ref, seen.team[2]!.ref], view: 'week',
    day: '2026-11-30', meetingMinutes: 30 }), { status: 'dispatched' })
  assert.equal(f.shows.length, 1)
  const change = f.shows[0] as { people: string[]; view: string; day: Date; length: string }
  assert.deepEqual(change.people, [PETR, EVA])
  assert.equal(change.view, 'week')
  assert.equal(change.length, '30')
  assert.deepEqual([change.day.getFullYear(), change.day.getMonth(), change.day.getDate()], [2026, 10, 30])
  // The references ended with the change: the page shows something else now.
  assert.deepEqual(f.run('calendar_show', { people: [seen.team[1]!.ref] }),
    { status: 'failed', error: 'current_calendar_reference_required' })
  // An empty list is everyone.
  f.inspect()
  assert.equal(f.run('calendar_show', { people: [] }).status, 'dispatched')
  assert.equal((f.shows[1] as { people: unknown }).people, null)
})

test('a user id, a guess and another kind of reference are refused', () => {
  const f = fixture()
  const seen = f.inspect()
  for (const people of [[PETR], ['not-a-reference'], [seen.freeForAll.times[0]!.ref], 'everyone']) {
    assert.equal(f.run('calendar_show', { people }).status, 'failed')
  }
  assert.equal(f.run('calendar_show', { day: '2026-02-31' }).status, 'failed')
  assert.equal(f.run('calendar_show', { view: 'month' }).status, 'failed')
  assert.equal(f.run('calendar_show', { meetingMinutes: 45 }).status, 'failed')
  assert.equal(f.run('calendar_show', {}).status, 'failed')
  assert.equal(f.run('calendar_open_free_time', { ref: seen.team[0]!.ref }).status, 'failed')
  assert.deepEqual([f.shows.length, f.opened.length], [0, 0], 'nothing was done')
})

test('a free time opens the meeting dialog once, and only while the page still shows it', () => {
  const f = fixture()
  const stale = f.inspect().freeForAll.times[0]!.ref
  // The page read again: what was inspected is no longer what is shown.
  f.change(snapshotOf())
  assert.equal(f.run('calendar_open_free_time', { ref: stale }).status, 'failed')
  const fresh = f.inspect().freeForAll.times[0]!.ref
  assert.deepEqual(f.run('calendar_open_free_time', { ref: fresh }), { status: 'dispatched' })
  assert.deepEqual(f.opened.map((slot) => [slot.start.toISOString(), slot.end.toISOString()]),
    [['2026-11-23T14:00:00.000Z', '2026-11-23T16:00:00.000Z']])
  assert.equal(f.run('calendar_open_free_time', { ref: fresh }).status, 'failed', 'a reference is spent by its use')
})

test('a page that shows nothing is read as nothing', () => {
  const f = fixture(null)
  assert.deepEqual(f.run('calendar_inspect'), { status: 'failed', error: 'current_calendar_required' })
  assert.equal(f.run('calendar_show', { view: 'week' }).status, 'failed')
})
