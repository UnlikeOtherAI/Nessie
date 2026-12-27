import assert from 'node:assert/strict'
import test from 'node:test'

import type { CalendarSchedule, NessieCalendarEvent } from '@nessie/schemas'

import { planDays, type PlanView } from '../src/components/features/calendar/calendar-address'
import {
  fieldsOf, formOf, newForm, newPlanSpan, nextSpan, nothingChanged, patchOf, spanOf, withStart, writeOf,
} from '../src/components/features/calendar/event-form'
import {
  cellChange, cellStart, checksWithBusy, draftsIn, hoursOf, scheduledEvents, shiftRows,
} from '../src/components/features/calendar/shift-rows'

/**
 * The team's shifts as values: the board's rows, what a drop changes, and what
 * the dialog sends (docs/standards/nessie-calendars.md → "Shifts").
 */

const JANA = '11111111-1111-4111-8111-111111111111'
const PETR = '22222222-2222-4222-8222-222222222222'
const EVA = '33333333-3333-4333-8333-333333333333'
const id = (last: number) => `44444444-4444-4444-8444-${String(last).padStart(12, '0')}`
const NORTH = { id: id(1), name: 'North', colour: null }
const HARBOUR = { id: id(2), name: 'Harbour', address: 'Pier 1' }
const VAN = { id: id(3), name: 'Van 2', kind: 'vehicle' as const }
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute)
const day = (value: number) => at(value, 0)

test('the calendar header starts an event or shift in the displayed dates', () => {
  const now = at(25, 13, 15)
  const shown = (view: PlanView, date: number) => ({ view, day: day(date), days: planDays(view, day(date)) })
  for (const view of ['day', 'month'] as const) {
    const chosen = shown(view, 27)
    assert.deepEqual(newPlanSpan('event', chosen, now), { start: at(27, 9), end: at(27, 10) })
    assert.deepEqual(newPlanSpan('shift', chosen, now), { start: at(27, 8), end: at(27, 16) })
  }
  for (const view of ['week', 'list'] as const) {
    const current = shown(view, 23)
    assert.deepEqual(newPlanSpan('event', current, now), { start: at(25, 14), end: at(25, 15) })
    assert.deepEqual(newPlanSpan('shift', current, now), { start: at(25, 8), end: at(25, 16) })
  }
  assert.deepEqual(newPlanSpan('shift', shown('week', 18), now), { start: at(16, 8), end: at(16, 16) })
  assert.deepEqual(newPlanSpan('event', shown('list', 30), now), { start: at(30, 9), end: at(30, 10) })
  assert.deepEqual(newPlanSpan('event', shown('day', 25), at(25, 23, 30)), { start: at(26, 0), end: at(26, 1) })
  const spring = nextSpan('event', new Date(2026, 2, 29, 0, 30))
  assert.ok(spring.end > spring.start, 'a skipped local hour cannot leave a zero-length event')
})

const shift = (more: Partial<NessieCalendarEvent> = {}): NessieCalendarEvent => ({
  id: 's1', calendarId: 'team', kind: 'shift', title: 'Install', start: at(23, 8).toISOString(), end: at(23, 16).toISOString(),
  allDay: false, away: false, everyone: false, attendees: [JANA, PETR], ...more,
})
const scheduleOf = (events: NessieCalendarEvent[], more: Partial<CalendarSchedule> = {}): CalendarSchedule => ({
  from: at(23, 0).toISOString(), to: at(30, 0).toISOString(), canPlan: true, scheduleCalendarId: 'team',
  people: [JANA, PETR, EVA].map((userId, index) => ({
    userId, displayName: ['Jana', 'Petr', 'Eva'][index]!, self: userId === JANA, colour: null, workingHours: null, timeOff: [],
  })),
  calendars: [{ id: 'team', kind: 'team', name: 'Shifts', projectId: null, mine: false, canChange: true, events }],
  mine: [], crews: [{ ...NORTH, members: [JANA], leadUserId: null, placeId: null, bookableIds: [], notes: '' }],
  places: [], bookables: [{ ...VAN, detail: '', seats: 3, notes: '' }], travel: [], checks: [], against: [], ...more,
} as CalendarSchedule)
const keys = (events: readonly NessieCalendarEvent[]) => events.map((event) => event.id)

test('one row for each person, with what still needs people always first', () => {
  const holiday = shift({ id: 'h1', kind: 'event', title: 'Holiday', away: true, attendees: [EVA] })
  const meeting = shift({ id: 'm1', kind: 'event', title: 'Stand-up', attendees: [EVA] })
  const rows = shiftRows(scheduleOf([shift(), shift({ id: 's2', attendees: [], headcount: 2 }), holiday, meeting]), 'person')
  assert.deepEqual(rows.map((row) => [row.key, keys(row.events)]), [
    ['open', ['s2']], [JANA, ['s1']], [PETR, ['s1']],
    // A holiday takes the day, so it is on the row; a meeting is not shift work.
    [EVA, ['h1']],
  ])
})

test('work with nobody on it is never left off: it has a row, and a journey stands beside its shift', () => {
  const way = (more: Partial<NessieCalendarEvent>) => shift({ kind: 'journey', attendees: [], leg: 'there', ...more })
  const gone = shift({ id: 's4', attendees: ['99999999-9999-4999-8999-999999999999'] })
  const rows = shiftRows(scheduleOf([
    shift({ id: 's2', attendees: [], headcount: 2 }), way({ id: 'j2', shiftId: 's2' }),
    shift({ id: 's3', attendees: [] }), way({ id: 'j3', shiftId: 's3' }), gone,
  ]), 'person')
  assert.deepEqual(rows.map((row) => [row.key, keys(row.events)]),
    [['open', ['s2', 'j2']], ['none', ['s3', 'j3', 's4']], [JANA, []], [PETR, []], [EVA, []]])
  const nobody = shift({ id: 's3', attendees: [] })
  assert.deepEqual(cellChange(nobody, { row: 'none', day: day(23) }, { row: EVA, day: day(23) }, 'person'), { attendees: [EVA] })
  assert.deepEqual(cellChange(nobody, { row: 'none', day: day(23) }, { row: 'open', day: day(23) }, 'person'), { headcount: 1 })
})

test('the same week by crew, project, place and vehicle, and a row for what has none', () => {
  const placed = shift({ id: 's2', crew: NORTH, place: HARBOUR, bookables: [VAN], project: { id: 'p1', name: 'Pier' } })
  const schedule = scheduleOf([shift(), placed])
  assert.deepEqual(shiftRows(schedule, 'crew').map((row) => [row.key, keys(row.events)]),
    [['open', []], [NORTH.id, ['s2']], ['none', ['s1']]])
  assert.deepEqual(shiftRows(schedule, 'project').map((row) => row.key), ['open', 'p1', 'none'])
  assert.deepEqual(shiftRows(schedule, 'place').map((row) => row.name), [null, 'Harbour', null])
  assert.deepEqual(shiftRows(schedule, 'bookable').map((row) => keys(row.events)), [[], ['s2'], ['s1']])
})

test('an event the reader sees twice is counted once', () => {
  const schedule = scheduleOf([shift()], { mine: [shift(), shift({ id: 's9', start: at(23, 6).toISOString() })] })
  assert.deepEqual(keys(scheduledEvents(schedule)), ['s9', 's1'])
})

test('another day keeps the time of day; another row hands over only what the rows are for', () => {
  const event = shift({ leadUserId: JANA })
  assert.deepEqual(cellChange(event, { row: JANA, day: day(23) }, { row: JANA, day: day(26) }, 'person'),
    { start: at(26, 8).toISOString(), end: at(26, 16).toISOString() })
  assert.deepEqual(cellChange(event, { row: JANA, day: day(23) }, { row: EVA, day: day(23) }, 'person'),
    { attendees: [PETR, EVA], leadUserId: null })
  // Taken off and put on nobody's row: the place is still to fill.
  assert.deepEqual(cellChange(event, { row: PETR, day: day(23) }, { row: 'open', day: day(23) }, 'person'),
    { attendees: [JANA], headcount: 2 })
  assert.deepEqual(cellChange(shift({ bookables: [VAN] }), { row: VAN.id, day: day(23) }, { row: 'none', day: day(23) }, 'bookable'),
    { bookableIds: [] })
  assert.equal(cellChange(event, { row: JANA, day: day(23) }, { row: JANA, day: day(23) }, 'person'), null)
  assert.equal(cellChange(shift({ everyone: true }), { row: JANA, day: day(23) }, { row: EVA, day: day(23) }, 'person'), null)
  assert.deepEqual(cellStart(NORTH.id, 'crew'), { crewId: NORTH.id })
  assert.deepEqual(cellStart('open', 'person'), {})
})

test('a person’s own calendar adds its clashes, and never the shift itself', () => {
  const schedule = scheduleOf([shift()])
  const person = (events: unknown[]) => [{
    userId: JANA, displayName: 'Jana', self: true, colour: null, sharing: 'everything', calendar: 'connected', events, workingHours: null, timeOff: [],
  }] as unknown as Parameters<typeof checksWithBusy>[1]
  const own = { id: 'g1', start: at(23, 9).toISOString(), end: at(23, 10).toISOString(), allDay: false }
  assert.deepEqual(checksWithBusy(schedule, person([own])).map((check) => [check.kind, check.userId, check.eventId]), [['busy', JANA, 's1']])
  assert.deepEqual(checksWithBusy(schedule, person([{ ...own, eventId: 's1' }])), [])
  assert.deepEqual(checksWithBusy(schedule, person([{ ...own, free: true }])), [])
  assert.deepEqual(checksWithBusy(schedule, undefined), [])
})

test('planned hours leave out the break, and only drafts the reader may publish are offered', () => {
  const schedule = scheduleOf([shift({ breakMinutes: 30 }), shift({ id: 's2', draft: true, attendees: [EVA] }),
    shift({ id: 'j1', kind: 'journey', draft: true, shiftId: 's2', leg: 'there' })])
  const hours = hoursOf(schedule, [day(23)])
  assert.equal(hours.get(JANA)?.workMinutes, 7 * 60 + 30)
  assert.deepEqual(keys(draftsIn(schedule)), ['s2'])
  const kept = schedule.calendars.map((calendar) => ({ ...calendar, canChange: false }))
  assert.deepEqual(draftsIn({ ...schedule, calendars: kept }), [])
})

test('a journey may change only the end away from its shift and the driver can still be chosen', () => {
  const journey = { kind: 'journey' } as const
  const there = fieldsOf(journey, false, 'there')
  const back = fieldsOf(journey, false, 'back')
  const separate = fieldsOf(journey, false)
  assert.deepEqual([there.start, there.end, there.people, there.lead], [true, false, false, 'drives'])
  assert.deepEqual([back.start, back.end, back.people, back.lead], [false, true, false, 'drives'])
  assert.deepEqual([separate.start, separate.end, separate.people], [true, true, true])
})

test('moving the start keeps the length, also through midnight, and a weekly repeat follows its day', () => {
  const night = newForm({ kind: 'shift', calendarId: 'team', title: 'Night', start: at(23, 22), end: at(24, 6) })
  const later = withStart(night, { startTime: '23:30' })
  assert.deepEqual([later.endDay, later.endTime], ['2026-11-24', '07:30'])
  const wednesday = withStart(night, { startDay: '2026-11-25' })
  assert.deepEqual([wednesday.endDay, wednesday.repeat.days], ['2026-11-26', ['wed']])
  const whole = newForm({ kind: 'event', calendarId: 'team', allDay: true, start: day(23), end: day(25) })
  assert.deepEqual([whole.startDay, whole.endDay], ['2026-11-23', '2026-11-24'])
  assert.deepEqual(spanOf(whole), { start: day(23), end: day(25) })
  assert.deepEqual(nextSpan('shift', at(23, 14)), { start: at(24, 8), end: at(24, 16) })
})

test('the dialog says which field is wrong, and sends only what this kind of event has', () => {
  const start = { calendarId: 'team', start: at(23, 8), end: at(23, 16) }
  assert.deepEqual(writeOf(newForm({ kind: 'shift', ...start }), { personal: false, draft: false }), { problem: 'title' })
  assert.deepEqual(writeOf(newForm({ kind: 'shift', ...start, title: 'x', end: at(23, 7) }), { personal: false, draft: false }), { problem: 'time' })
  const written = writeOf(newForm({
    kind: 'shift', ...start, title: 'Install', attendees: [JANA], headcount: '3', breakMinutes: '30', placeId: HARBOUR.id,
    location: 'ignored: the place says where', bookableIds: [VAN.id], away: true,
  }), { personal: false, draft: true })
  assert.ok('event' in written)
  const { headcount, breakMinutes, placeId, draft, away } = written.event
  assert.deepEqual([headcount, breakMinutes, placeId, draft, away],
    [3, 30, HARBOUR.id, true, false])
  // A person's own time names nobody and is never a draft.
  const own = writeOf(newForm({ kind: 'block', ...start, calendarId: 'mine', title: 'Focus', attendees: [PETR] }), { personal: true, draft: true })
  assert.ok('event' in own)
  assert.deepEqual([own.event.attendees, own.event.draft], [[], undefined])
})

test('a change sends only what changed, with a start and an end together', () => {
  const before = formOf({ event: shift({ id: 's1', attendees: [JANA], place: HARBOUR }), journeys: [] })
  const same = patchOf(before, before, { personal: false, scope: 'one' })
  assert.ok('patch' in same && nothingChanged(same.patch))
  const later = patchOf(before, { ...before, endTime: '17:00' }, { personal: false, scope: 'following' })
  assert.deepEqual('patch' in later && later.patch, {
    start: at(23, 8).toISOString(), end: at(23, 17).toISOString(), scope: 'following',
  })
  const published = patchOf(before, { ...before, title: 'Install pumps' }, { personal: false, scope: 'one', publish: true })
  assert.deepEqual('patch' in published && published.patch, { title: 'Install pumps', draft: false, scope: 'one' })
})
