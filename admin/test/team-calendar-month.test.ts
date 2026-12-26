import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultWorkingHours, type NessieCalendar, type TeamCalendarEvent, type TeamCalendarPerson } from '@nessie/schemas'

import { CALENDAR_VIEWS } from '../src/components/features/team-calendar/calendar-address'
import { dayKey, monthDays } from '../src/components/features/team-calendar/days'
import { calendarMonthOf, freeMonthOf, monthDaysOf } from '../src/components/features/team-calendar/month'

// The team's month (docs/standards/team-calendar.md): how full each person's
// day is, and who is away. Monday 23 November 2026, local time.
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 10, day, hours, minutes)
const DAYS = monthDays(at(23, 12))
const timed = (id: string, start: Date, end: Date, extra: Partial<TeamCalendarEvent> = {}): TeamCalendarEvent => ({
  id, start: start.toISOString(), end: end.toISOString(), allDay: false, ...extra,
})
// Monday to Friday, 09:00 to 17:00, in the zone this test runs in.
const HOURS = defaultWorkingHours(Intl.DateTimeFormat().resolvedOptions().timeZone)
const person = (overrides: Partial<TeamCalendarPerson> = {}): TeamCalendarPerson => ({
  userId: 'jana', displayName: 'Jana', self: false, sharing: 'titles', colour: null, calendar: 'connected', events: [],
  workingHours: HOURS, timeOff: [], ...overrides,
})
const dayOf = (overrides: Partial<TeamCalendarPerson>, day: number) => monthDaysOf(person(overrides), DAYS)[day - 1]!

test('a month is every day of it, from the first to the last', () => {
  assert.ok(CALENDAR_VIEWS.includes('month'))
  assert.equal(DAYS.length, 30)
  assert.deepEqual([dayKey(DAYS[0]!), dayKey(DAYS[29]!)], ['2026-11-01', '2026-11-30'])
  assert.equal(monthDays(new Date(2028, 1, 29)).length, 29)
})

test('a day is as full as the share of its working hours that is taken, counted once', () => {
  const events = [timed('a', at(23, 9), at(23, 11), { title: 'Demo' }), timed('b', at(23, 10), at(23, 13), { title: 'Fitting' })]
  const monday = dayOf({ events }, 23)
  assert.deepEqual([monday.minutes, monday.taken, monday.titles, monday.off, monday.away], [240, 0.5, ['Demo', 'Fitting'], false, null])
  assert.equal(dayOf({ events }, 24).minutes, 0)
  // More than a working day is a full one, and a shift at the weekend is measured against a usual day.
  assert.equal(dayOf({ events: [timed('long', at(24, 6), at(24, 22))] }, 24).taken, 1)
  const saturday = dayOf({ events: [timed('s', at(28, 8), at(28, 12))] }, 28)
  assert.deepEqual([saturday.off, saturday.taken], [true, 0.5])
  assert.equal(dayOf({ workingHours: null }, 28).off, false, 'nobody is said not to work who set no hours')
})

test('what is marked free takes nothing, and a day nobody may read by title has none', () => {
  const free = dayOf({ events: [timed('f', at(23, 9), at(23, 17), { free: true, title: 'Maybe the fair' })] }, 23)
  assert.deepEqual([free.minutes, free.titles], [0, ['Maybe the fair']])
  assert.deepEqual(dayOf({ events: [timed('b', at(23, 9), at(23, 10))] }, 23).titles, [])
})

test('somebody is away for the whole of their working day, or for a part of it', () => {
  const off = (start: Date, end: Date) => ({ timeOff: [{ start: start.toISOString(), end: end.toISOString() }] })
  assert.equal(dayOf(off(at(23, 9), at(23, 17)), 23).away, 'whole', 'the working hours are the day')
  assert.equal(dayOf(off(at(23, 13), at(23, 17)), 23).away, 'part')
  const holiday = off(at(23, 0), at(30, 0))
  assert.deepEqual([22, 23, 29, 30].map((day) => dayOf(holiday, day).away), [null, 'whole', 'whole', null])
  const away = dayOf({ events: [{ id: 'h', start: '2026-11-24', end: '2026-11-25', allDay: true, away: true, title: 'Holiday' }] }, 24)
  assert.deepEqual([away.away, away.minutes, away.titles], ['whole', 0, ['Holiday']], 'being away is not being busy')
})

test('an event without hours takes the whole day, on every day it covers', () => {
  const fair = { events: [{ id: 'd', start: '2026-11-25', end: '2026-11-27', allDay: true, title: 'Trade fair' }] }
  assert.deepEqual([24, 25, 26, 27].map((day) => dayOf(fair, day).allDay), [false, true, true, false])
  assert.equal(dayOf(fair, 25).taken, 1)
})

test('a calendar kept in Nessie counts its events, and time free together is measured a day at a time', () => {
  const calendar = { id: 'c', kind: 'team', name: 'Team days', projectId: null, mine: false, canChange: true, events: [
    { id: '1', title: 'Briefing', start: at(23, 16).toISOString(), end: at(23, 17).toISOString(), away: false },
    { id: '2', title: 'Closed', start: at(23, 0).toISOString(), end: at(25, 0).toISOString(), away: true },
  ] } as unknown as NessieCalendar
  const month = calendarMonthOf(calendar, DAYS)
  assert.deepEqual([23, 24, 25].map((day) => [month[day - 1]!.count, month[day - 1]!.away]),
    [[2, false], [1, true], [0, false]])
  assert.deepEqual(month[22]!.titles, ['Closed', 'Briefing'])
  const free = freeMonthOf([{ start: at(23, 9), end: at(23, 11) }, { start: at(23, 15), end: at(23, 17) }], DAYS)
  assert.deepEqual([free[22]!.minutes, free[22]!.taken, free[23]!.minutes], [240, 0.5, 0])
})
