import assert from 'node:assert/strict'
import test from 'node:test'

import { TEAM_CALENDAR_MAX_RANGE_MS, type NessieCalendarEvent, type TeamCalendarWeek } from '@nessie/schemas'

import {
  calendarEventPath, calendarPath, calendarTabOf, planDays, planRange, planStep,
} from '../src/components/features/calendar/calendar-address'
import {
  awaitsAnswer, entriesOn, freeMinutesOn, nextGap, ownEntries, spansDay, ticketsToPlan, type PlanEntry,
} from '../src/components/features/calendar/plan-entries'
import { atMinute, firstMinuteOf, movedTo, placeEntries, stretchedBy } from '../src/components/features/calendar/plan-layout'
import { dayKey } from '../src/components/features/team-calendar/days'
import { weekInOwnDays } from '../src/facades/team-calendar/own-days'

/**
 * One person's plan as values: which days a view draws, what is on them and
 * where, and the next free time for a ticket (docs/standards/nessie-calendars.md).
 */

const ME = '11111111-1111-4111-8111-111111111111'
const words = { untitled: 'Untitled', busy: 'Busy', away: 'Away' }
/** Local times: the plan is drawn on the reader's clock. */
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute)
const entry = (id: string, start: Date, end: Date, more: Partial<PlanEntry> = {}): PlanEntry =>
  ({ id, kind: 'event', title: id, start, end, allDay: false, canChange: true, ...more })
const event = (more: Partial<NessieCalendarEvent>): NessieCalendarEvent => ({
  id: 'e1', calendarId: 'c1', kind: 'event', title: 'Install', start: at(23, 8).toISOString(), end: at(23, 16).toISOString(),
  allDay: false, away: false, everyone: false, attendees: [ME], ...more,
})

test('an address opens the part it names, and one from before the parts opens the team', () => {
  const tab = (search: string) => calendarTabOf(new URLSearchParams(search))
  assert.equal(tab(''), 'mine')
  assert.equal(tab('tab=shifts&view=month'), 'shifts')
  assert.equal(tab('schedule=1&guest=client%40acme.test'), 'team')
  assert.equal(tab('calendar=c1&view=week'), 'team')
  assert.equal(tab('tab=nothing'), 'mine')
  assert.equal(calendarPath({ tab: 'shifts', day: '2026-11-23' }), '/calendar?tab=shifts&day=2026-11-23')
  assert.equal(calendarPath(), '/calendar')
  assert.equal(calendarEventPath('a/b'), '/calendar/events/a%2Fb')
})

test('a week starts on Monday, a month is whole weeks, and both fit one read', () => {
  const day = at(25, 0)
  assert.deepEqual(planDays('week', day).map(dayKey),
    ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29'])
  for (let month = 0; month < 48; month += 1) {
    const days = planDays('month', new Date(2026, month, 15))
    assert.equal(days.length % 7, 0)
    assert.equal(days[0]!.getDay(), 1)
    assert.ok(days.some((date) => dayKey(date) === dayKey(new Date(2026, month, 1))))
    assert.ok(days.some((date) => dayKey(date) === dayKey(new Date(2026, month + 1, 0))))
    const { from, to } = planRange(days)
    // Also the months the clocks change in, wherever the test runs.
    assert.ok(Date.parse(to) - Date.parse(from) <= TEAM_CALENDAR_MAX_RANGE_MS)
  }
})

test('stepping a month keeps the day, or takes the last one of a shorter month', () => {
  assert.equal(dayKey(planStep('month', new Date(2027, 0, 31), 1)), '2027-02-28')
  assert.equal(dayKey(planStep('month', new Date(2027, 2, 31), -1)), '2027-02-28')
  assert.equal(dayKey(planStep('week', at(23, 0), -1)), '2026-11-16')
  assert.equal(dayKey(planStep('day', at(30, 0), 1)), '2026-12-01')
})

test('what overlaps stands side by side, and what follows has the whole width again', () => {
  const day = at(23, 0)
  const placed = placeEntries([
    entry('a', at(23, 9), at(23, 11)), entry('b', at(23, 10), at(23, 12)), entry('c', at(23, 11), at(23, 12)),
    entry('d', at(23, 13), at(23, 13, 5)),
  ], day)
  const of = (id: string) => placed.find((item) => item.entry.id === id)!
  assert.deepEqual([of('a').column, of('a').columns], [0, 2])
  assert.deepEqual([of('b').column, of('b').columns], [1, 2])
  assert.deepEqual([of('c').column, of('c').columns], [0, 2])
  assert.deepEqual([of('d').column, of('d').columns], [0, 1])
  assert.ok(of('d').height > 5, 'a five-minute call can still be pressed')
})

test('a night shift is drawn on both of its days', () => {
  const night = entry('night', at(23, 22), at(24, 6))
  const first = placeEntries([night], at(23, 0))[0]!
  const second = placeEntries([night], at(24, 0))[0]!
  assert.deepEqual([first.top, first.top + first.height], [22 * 60, 24 * 60])
  assert.deepEqual([second.top, second.height], [0, 6 * 60])
  assert.equal(spansDay(night), false)
})

test('dropping keeps the length and lands on a quarter; stretching keeps the start', () => {
  const odd = entry('odd', at(23, 9, 7), at(23, 9, 52))
  const next = movedTo(odd, at(25, 0))
  assert.deepEqual([next.start, next.end], [at(25, 9, 7), at(25, 9, 52)])
  assert.deepEqual(movedTo(odd, at(23, 0), 20).start, at(23, 9, 30))
  assert.equal(dayKey(movedTo(odd, at(23, 0), -2000).start), '2026-11-23')
  assert.deepEqual(stretchedBy(odd, -500).end, at(23, 9, 22))
  assert.deepEqual(atMinute(at(23, 0), 90), at(23, 1, 30))
  assert.equal(firstMinuteOf([entry('early', at(23, 6, 30), at(23, 7))], 9 * 60), 5 * 60 + 30)
})

test('a person’s days hold every source once: calendars in Nessie, connected ones, tickets due and time off', () => {
  const week = {
    people: [{
      userId: ME, displayName: 'Jana', self: true, colour: null, sharing: 'everything', calendar: 'connected', workingHours: null,
      timeOff: [{ id: 'o1', start: at(27, 0).toISOString(), end: at(28, 0).toISOString() }],
      events: [
        // The same shift, as the team is shown it: it stands on the page once.
        { id: 'x', eventId: 'e1', start: at(23, 8).toISOString(), end: at(23, 16).toISOString(), allDay: false },
        { id: 'g1', start: at(24, 9).toISOString(), end: at(24, 10).toISOString(), allDay: false, title: 'Dentist' },
        { id: 'g2', start: '2026-11-25', end: '2026-11-26', allDay: true, free: true, title: 'Birthday' },
      ],
    }],
    roster: [], calendars: [], mine: [event({ kind: 'shift' })],
    items: [
      // A due day is stored as its midnight in UTC, and is that day wherever the reader is.
      { id: 't1', title: 'Order pumps', due: '2026-11-24T00:00:00.000Z', done: false, assigneeUserId: ME, projectId: 'p1' },
      { id: 't2', title: 'Somebody else’s', due: '2026-11-24T00:00:00.000Z', done: false, assigneeUserId: 'other', projectId: 'p1' },
    ],
  } as unknown as TeamCalendarWeek
  const entries = ownEntries(week, words, at(22, 12))
  assert.deepEqual(entries.map(({ id, kind, title }) => [id, kind, title]), [
    ['e1', 'shift', 'Install'], ['connected:g1', 'busy', 'Dentist'], ['connected:g2', 'busy', 'Birthday'],
    ['due:t1', 'due', 'Order pumps'], ['off:o1', 'off', 'Away'],
  ])
  assert.equal(entries[0]!.unanswered, true)
  assert.equal(entries[0]!.canChange, false, 'the shift is on a calendar this person does not plan')
  assert.equal(entries[0]!.to, '/calendar/events/e1')
  assert.equal(entries[3]!.to, '/projects/p1/board?task=t1')
  const tuesday = entriesOn(entries, at(24, 0))
  assert.deepEqual([tuesday.whole.map(({ id }) => id), tuesday.timed.map(({ id }) => id)], [['due:t1'], ['connected:g1']])
  // The birthday is on the day it is on, wherever the reader is.
  assert.deepEqual(entriesOn(entries, at(25, 0)).whole.map(({ id }) => id), ['connected:g2'])
  // Work the reader said they cannot do stays in view and takes none of their time.
  const declined = event({ kind: 'shift', answers: [{ userId: ME, answer: 'declined' }] })
  const [no] = ownEntries({ ...week, mine: [declined] }, words, at(22, 12))
  assert.deepEqual([no!.declined, no!.free, no!.unanswered], [true, true, undefined])
})

test('whole days written in another zone are the same days of the reader’s own', () => {
  const days = (hours: number, more: Partial<NessieCalendarEvent> = {}) => weekInOwnDays({
    people: [], roster: [], items: [], mine: [event({
      allDay: true, start: at(23, hours).toISOString(), end: at(25, hours).toISOString(), ...more,
    })],
  } as unknown as TeamCalendarWeek).mine[0]!
  const whole = [at(23, 0).toISOString(), at(25, 0).toISOString()]
  // An hour east of the reader, five and eleven hours west of them, and in their own zone.
  for (const hours of [-1, 5, 11, 0]) assert.deepEqual([days(hours).start, days(hours).end], whole)
  const timed = days(-1, { allDay: false })
  assert.equal(timed.start, at(23, -1).toISOString(), 'what has an hour keeps it')
})

test('a shift asks for an answer until it is given, over, or not published yet', () => {
  const now = at(22, 12)
  const shift = event({ kind: 'shift' })
  assert.equal(awaitsAnswer(shift, ME, now), true)
  assert.equal(awaitsAnswer({ ...shift, draft: true }, ME, now), false)
  assert.equal(awaitsAnswer({ ...shift, kind: 'event' }, ME, now), false)
  assert.equal(awaitsAnswer(shift, 'somebody', now), false)
  assert.equal(awaitsAnswer(shift, ME, at(23, 17)), false)
  assert.equal(awaitsAnswer({ ...shift, answers: [{ userId: ME, answer: 'accepted' }] } as NessieCalendarEvent, ME, now), false)
})

test('free time leaves out what is planned, and not a due date, a draft or what is marked free', () => {
  const hours = null
  const busy = [
    entry('meeting', at(23, 9), at(23, 12)), entry('due', at(23, 0), at(24, 0), { kind: 'due', allDay: true }),
    entry('draft', at(23, 12), at(23, 13), { draft: true }), entry('free', at(23, 12), at(23, 17), { free: true }),
  ]
  // With no hours set the page does not guess how much of a day is left, and looks for a gap from nine to five.
  assert.equal(freeMinutesOn(busy, hours, at(23, 0)), null)
  assert.deepEqual(nextGap(busy, hours, [at(23, 0)], at(23, 7), 60), { start: at(23, 12), end: at(23, 13) })
  assert.deepEqual(nextGap(busy, hours, [at(23, 0)], at(23, 12, 7), 60), { start: at(23, 12, 15), end: at(23, 13, 15) })
  // Saturday and Sunday are nobody's working day until they say so.
  assert.equal(nextGap([], hours, [at(28, 0), at(29, 0)], at(28, 7), 60), null)
})

test('a ticket waits for time until some is set aside for it from now on', () => {
  // A due date is a day, kept as its midnight in UTC wherever the reader is.
  const ticket = (id: string, dueDate: string | null) => ({ id, title: id, dueDate, projectId: 'p1' })
  const now = at(23, 12)
  const planned = (id: string, end: Date) => entry(`for-${id}`, at(20, 9), end, {
    event: event({ task: { id, title: id, number: 1, projectId: 'p1', done: false } }),
  })
  const groups = ticketsToPlan([
    ticket('later', null), ticket('due', '2026-11-25T00:00:00.000Z'), ticket('late', '2026-11-20T00:00:00.000Z'),
    ticket('has-time', '2026-11-25T00:00:00.000Z'), ticket('had-time', '2026-11-24T00:00:00.000Z'),
  ], [planned('has-time', at(24, 10)), planned('had-time', at(20, 10))], { now, until: at(30, 0) })
  assert.deepEqual([groups.late, groups.due, groups.later].map((group) => group.map(({ id }) => id)),
    [['late'], ['had-time', 'due'], ['later']])
})
