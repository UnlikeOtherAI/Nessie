import assert from 'node:assert/strict'
import { test } from 'node:test'

import { CalendarRepeatSchema, repeatDates, type CalendarRepeat } from '../calendar-repeat.js'
import { calendarRecordKey, CalendarScheduleQuerySchema, parseCalendarRecordKey } from '../calendar-schedule.js'
import type { NessieCalendarEvent } from '../nessie-calendar.js'
import {
  candidateChecks, markRepeatedChecks, openPlaces, plannedTime, scheduleChecks, type ScheduleCheckPerson,
} from '../schedule-checks.js'

/** Repeats and the checks of a plan, from facts alone (docs/standards/nessie-calendars.md). */

const repeat = (rule: CalendarRepeat, first: string) => repeatDates(CalendarRepeatSchema.parse(rule), first)

test('a repeat falls on its days, and always on the first', () => {
  assert.deepEqual(repeat({ every: 'day', interval: 3, until: '2026-11-30' }, '2026-11-23'),
    ['2026-11-23', '2026-11-26', '2026-11-29'])
  // Every second week on Monday and Wednesday, asked for on a Tuesday.
  assert.deepEqual(repeat({ every: 'week', interval: 2, days: ['mon', 'wed'], until: '2026-12-10' }, '2026-11-24'),
    ['2026-11-24', '2026-11-25', '2026-12-07', '2026-12-09'])
  assert.deepEqual(repeat({ every: 'rota', on: 2, off: 2, until: '2026-11-30' }, '2026-11-23'),
    ['2026-11-23', '2026-11-24', '2026-11-27', '2026-11-28'])
  // A month without the day has its last one instead, and the next month has the day again.
  assert.deepEqual(repeat({ every: 'month', interval: 1, until: '2027-04-30' }, '2027-01-31'),
    ['2027-01-31', '2027-02-28', '2027-03-31', '2027-04-30'])
})

test('a repeat ends: by its last day, and by a year at the most', () => {
  assert.deepEqual(repeat({ every: 'day', interval: 1, until: '2026-11-01' }, '2026-11-23'), ['2026-11-23'])
  assert.equal(repeat({ every: 'day', interval: 1, until: '2036-01-01' }, '2026-01-01').length, 367)
  assert.equal(CalendarRepeatSchema.safeParse({ every: 'day', interval: 1 }).success, false)
  assert.equal(CalendarRepeatSchema.safeParse({ every: 'day', interval: 1, until: '2026-02-31x' }).success, false)
})

test('a read covers a month drawn in whole weeks, with the hour a clock change adds', () => {
  const query = (from: string, to: string) => CalendarScheduleQuerySchema.safeParse({ from, to }).success
  assert.equal(query('2026-10-26T00:00:00-04:00', '2026-12-07T00:00:00-05:00'), true)
  assert.equal(query('2026-10-26T00:00:00Z', '2026-12-08T00:00:00Z'), false)
  assert.equal(query('2026-10-26T00:00:00Z', '2026-10-26T00:00:00Z'), false)
})

test('a customer’s record is named by one key, whatever its ids hold', () => {
  const reference = { provider: 'deepcrm' as const, objectId: 'company', recordId: 'a:b/c d' }
  assert.deepEqual(parseCalendarRecordKey(calendarRecordKey(reference)), reference)
  assert.equal(parseCalendarRecordKey('nothing'), null)
})

const [JANA, PETR, EVA] = ['jana', 'petr', 'eva'] as const
const person = (userId: string, more: Partial<ScheduleCheckPerson> = {}): ScheduleCheckPerson =>
  ({ userId, workingHours: null, timeOff: [], ...more })
const people = [person(JANA), person(PETR), person(EVA)]
const at = (day: number, hour: number, minute = 0) => new Date(Date.UTC(2026, 10, day, hour, minute)).toISOString()
const event = (
  id: string, start: string, end: string, more: Partial<NessieCalendarEvent> = {},
): NessieCalendarEvent => ({
  id, calendarId: 'c', kind: 'shift', title: id, start, end, allDay: false, away: false, everyone: false, attendees: [JANA], ...more,
})
const place = (id: string) => ({ id, name: id, address: '' })
const kinds = (input: Parameters<typeof scheduleChecks>[0]) =>
  scheduleChecks(input).map((check) => [check.kind, check.eventId, check.userId ?? check.bookableId ?? null])

test('one person on two things at once is said on each of the shifts, and a meeting only clashes', () => {
  const shift = event('shift', at(23, 8), at(23, 16))
  const other = event('other', at(23, 15), at(23, 20))
  const meeting = event('meeting', at(23, 9), at(23, 10), { kind: 'event' })
  assert.deepEqual(kinds({ events: [shift, other], people }), [['double_booked', 'shift', JANA], ['double_booked', 'other', JANA]])
  assert.deepEqual(kinds({ events: [shift, meeting], people }), [['double_booked', 'shift', JANA]])
  // One after another is not at once.
  assert.deepEqual(kinds({ events: [shift, event('next', at(23, 16), at(23, 18))], people }), [])
})

test('a clash is one thing to put right, however many shifts and journeys carry it', () => {
  const shift = event('shift', at(23, 8), at(23, 16))
  const there = event('there', at(23, 7), at(23, 8), { kind: 'journey', shiftId: 'shift', leg: 'there' })
  const other = event('other', at(23, 6), at(23, 12))
  const events = [there, shift, other]
  const found = markRepeatedChecks(scheduleChecks({ events, people }), events)
  assert.ok(found.length > 2, 'each of them is still marked')
  assert.deepEqual(new Set(found.map((check) => check.eventId)), new Set(['there', 'shift', 'other']))
  const listed = found.filter((check) => !check.repeats)
  assert.deepEqual(listed.map((check) => [check.kind, new Set([check.eventId, check.otherEventId])]),
    [['double_booked', new Set(['shift', 'other'])]], 'and the list names the shift, not its journey')
  // Two people in one clash are two things to put right.
  const both = [shift, other].map((entry) => ({ ...entry, attendees: [JANA, PETR] }))
  const checks = markRepeatedChecks(scheduleChecks({ events: both, people }), both)
  assert.equal(checks.filter((check) => !check.repeats).length, 2)
})

test('what is being written is checked as if it were planned, and never against itself', () => {
  const now = event('shift', at(23, 8), at(23, 16), { attendees: [JANA, PETR], headcount: 5,
    answers: [{ userId: PETR, answer: 'declined' }] })
  const there = event('there', at(23, 7), at(23, 8), { kind: 'journey', shiftId: 'shift', leg: 'there', attendees: [JANA, PETR] })
  const other = event('other', at(23, 17), at(23, 20))
  const plan = { events: [now, there, other], people }
  const said = (candidate: NessieCalendarEvent) =>
    candidateChecks(candidate, plan).map((check) => [check.kind, check.userId, check.otherEventId ?? null])
  // Moved over its own journey it clashes with nothing; who is missing is in the form already.
  const form: NessieCalendarEvent = { ...now }
  delete form.answers
  assert.deepEqual(said({ ...form, start: at(23, 7) }), [['declined', PETR, null]], 'and what people said still counts')
  assert.deepEqual(said({ ...form, attendees: [JANA], end: at(23, 18) }), [['double_booked', JANA, 'other']])
  assert.deepEqual(said(event('new', at(23, 19), at(23, 21))), [['double_booked', JANA, 'other']], 'nor does it have to exist')
})

test('away, busy elsewhere and outside working hours are told apart', () => {
  const hours = { timeZone: 'UTC', days: { mon: { start: '08:00', end: '16:00' } } } as unknown as ScheduleCheckPerson['workingHours']
  const shift = event('shift', at(23, 12), at(23, 18))
  const holiday = event('holiday', at(23, 0), at(24, 0), { kind: 'event', allDay: true, away: true })
  assert.deepEqual(kinds({ events: [shift, holiday], people }), [['away', 'shift', JANA]])
  const away = person(JANA, { timeOff: [{ start: at(23, 0), end: at(24, 0) }] })
  assert.deepEqual(kinds({ events: [shift], people: [away] }),
    [['away', 'shift', JANA]])
  const meeting = person(JANA, { busy: [{ start: new Date(at(23, 13)), end: new Date(at(23, 14)) }] })
  assert.deepEqual(kinds({ events: [shift], people: [meeting] }),
    [['busy', 'shift', JANA]])
  assert.deepEqual(kinds({ events: [shift], people: [person(JANA, { workingHours: hours })] }), [['outside_hours', 'shift', JANA]])
})

test('a shift is short by who is missing, and somebody who cannot come leaves their place open', () => {
  const declined = [{ userId: PETR, answer: 'declined' as const }] as NessieCalendarEvent['answers']
  const shift = event('shift', at(23, 8), at(23, 16), { attendees: [JANA, PETR], headcount: 3, answers: declined })
  assert.equal(openPlaces(shift), 2)
  assert.equal(openPlaces({ ...shift, headcount: undefined }), 0)
  const found = scheduleChecks({ events: [shift, event('same', at(23, 9), at(23, 10), { attendees: [PETR] })], people })
  // Petr said no, so the other shift is no clash.
  assert.deepEqual(found, [{ kind: 'short', eventId: 'shift', count: 2 }, { kind: 'declined', eventId: 'shift', userId: PETR }])
})

test('two places on one day need a way between them, long enough once it is known', () => {
  const first = event('first', at(23, 8), at(23, 11), { place: place('north') })
  const second = event('second', at(23, 11, 30), at(23, 15), { place: place('south') })
  const journey = event('journey', at(23, 11), at(23, 11, 30), { kind: 'journey' })
  assert.deepEqual(kinds({ events: [first, second], people }), [['no_journey', 'second', JANA]])
  assert.deepEqual(kinds({ events: [first, journey, second], people }), [])
  const travel = [{ fromPlaceId: 'south', toPlaceId: 'north', minutes: 45, distanceKm: null }]
  assert.deepEqual(scheduleChecks({ events: [first, second], people, travel }),
    [{ kind: 'late_journey', eventId: 'second', userId: JANA, otherEventId: 'first', minutes: 15 }])
})

test('too little rest between two working days, and not between two halves of one', () => {
  const late = event('late', at(23, 14), at(23, 23))
  const early = event('early', at(24, 6), at(24, 14))
  assert.deepEqual(scheduleChecks({ events: [late, early], people }),
    [{ kind: 'rest', eventId: 'early', userId: JANA, otherEventId: 'late', minutes: 7 * 60 }])
  assert.deepEqual(kinds({ events: [event('am', at(23, 6), at(23, 10)), event('pm', at(23, 14), at(23, 18))], people }), [])
})

test('one van is on one shift at a time and carries as many as it has seats', () => {
  const van = { id: 'van', name: 'Van', kind: 'vehicle' as const }
  const bookables = [{ id: 'van', kind: 'vehicle', seats: 2 }]
  const one = event('one', at(23, 8), at(23, 12), { bookables: [van] })
  const two = event('two', at(23, 11), at(23, 15), { attendees: [PETR], bookables: [van] })
  assert.deepEqual(kinds({ events: [one, two], people, bookables }), [['bookable_taken', 'one', 'van'], ['bookable_taken', 'two', 'van']])
  const ride = event('ride', at(23, 7), at(23, 8), { kind: 'journey', attendees: [JANA, PETR, EVA], bookables: [van] })
  assert.deepEqual(scheduleChecks({ events: [ride], people, bookables }), [{ kind: 'seats', eventId: 'ride', count: 1 }])
  assert.deepEqual(kinds({ events: [ride], people, bookables: [{ id: 'van', kind: 'vehicle', seats: null }] }), [])
})

test('planned time counts work less its breaks, travel apart, and only the part inside the range', () => {
  const hours = { timeZone: 'UTC', days: { mon: { start: '08:00', end: '16:00' }, tue: { start: '08:00', end: '16:00' } } } as unknown as
    ScheduleCheckPerson['workingHours']
  const [time] = plannedTime({
    events: [
      event('day', at(23, 8), at(23, 16), { breakMinutes: 30 }), event('there', at(23, 7), at(23, 8), { kind: 'journey' }),
      event('night', at(24, 22), at(25, 6)), event('holiday', at(24, 0), at(25, 0), { kind: 'event', away: true, allDay: true }),
    ],
    people: [person(JANA, { workingHours: hours, timeOff: [{ start: at(24, 0), end: at(25, 0) }] })],
    from: new Date(at(23, 0)), to: new Date(at(25, 0)),
  })
  assert.deepEqual(time, { userId: JANA, workMinutes: 7 * 60 + 30 + 2 * 60, travelMinutes: 60, hoursMinutes: 8 * 60 })
})
