import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { findCommonFreeTime, intersectIntervals, mergeIntervals, subtractIntervals } from '../free-time.js'
import { personalOnlySettingRefusal } from '../personal-only-settings.js'
import type { TeamCalendarEvent, TeamCalendarPerson } from '../team-calendar.js'
import {
  parseTimeOff, TIME_OFF_MAX_ENTRIES, TIME_OFF_SETTING_KEY, TimeOffSchema, timeOffWithin, withTimeOffAdded,
} from '../time-off.js'
import {
  defaultWorkingHours, defaultWorkingWeek, parseWorkingHours, parseWorkingWeek, WORKING_HOURS_SETTING_KEY,
  workingHoursIn, WorkingHoursSchema, workingIntervals, zonedInstant, zoneOffsetMinutes,
} from '../working-hours.js'

// Working hours, time off and when a group is free together
// (docs/standards/team-calendar.md). Monday 23 November 2026.
const at = (iso: string) => new Date(iso)
const span = (start: string, end: string) => ({ start: at(start), end: at(end) })
const iso = (intervals: readonly { start: Date; end: Date }[]) =>
  intervals.map((interval) => `${interval.start.toISOString()}/${interval.end.toISOString()}`)

describe('working hours', () => {
  it('start as Monday to Friday, nine to five, in the zone given', () => {
    const hours = defaultWorkingHours('Europe/Prague')
    assert.equal(WorkingHoursSchema.safeParse(hours).success, true)
    assert.deepEqual(hours.days.mon, { start: '09:00', end: '17:00' })
    assert.equal(hours.days.sat, null)
  })

  it('refuse an unknown zone, an end that is not later, and a week with no working day', () => {
    const hours = defaultWorkingHours('Europe/Prague')
    assert.equal(parseWorkingHours({ ...hours, timeZone: 'Mars/Olympus' }), null)
    assert.equal(parseWorkingHours({ ...hours, days: { ...hours.days, mon: { start: '17:00', end: '09:00' } } }), null)
    assert.equal(parseWorkingHours({ ...hours, days: { ...hours.days, mon: { start: '09:00', end: '09:00' } } }), null)
    const never = Object.fromEntries(Object.keys(hours.days).map((day) => [day, null]))
    assert.equal(parseWorkingHours({ timeZone: 'Europe/Prague', days: never }), null)
    assert.equal(parseWorkingHours('nine to five'), null)
    assert.equal(parseWorkingHours(undefined), null)
  })

  it('are the person\'s own: no organisation or team row, no lock, no value that is not a week', () => {
    const week = defaultWorkingWeek()
    const write = (scope: 'organization' | 'team' | 'user', locked: boolean, value: unknown) =>
      personalOnlySettingRefusal({ key: WORKING_HOURS_SETTING_KEY, scope, locked, value })
    assert.equal(write('user', false, week), null)
    assert.equal(write('user', false, null), null, 'clearing is allowed')
    assert.equal(write('organization', false, week)?.reason, 'scope')
    assert.equal(write('team', false, week)?.reason, 'scope')
    assert.equal(write('user', true, week)?.reason, 'scope')
    assert.equal(write('user', false, { timeZone: 'Europe/London' })?.reason, 'value')
    // Both shapes are read and written for this release: a week alone, and one carrying the zone its hours are in.
    assert.equal(write('user', false, defaultWorkingHours('Europe/London')), null)
    assert.deepEqual(parseWorkingWeek(week), week)
    assert.deepEqual(parseWorkingWeek({ ...week, timeZone: 'Europe/London' }), { ...week, timeZone: 'Europe/London' })
    // A zone the runtime no longer knows never loses the week.
    assert.deepEqual(parseWorkingWeek({ ...week, timeZone: 'Mars/Olympus' })?.days, week.days)
  })

  it('are in the person\'s own zone, else the zone an older row carries, else the default', () => {
    const own = { timeZone: 'America/New_York', setAtScope: 'user' as const }
    const teamDefault = { timeZone: 'Europe/Prague', setAtScope: 'team' as const }
    const none = { timeZone: 'UTC', setAtScope: null }
    const carried = { ...defaultWorkingWeek(), timeZone: 'Asia/Tokyo' }
    assert.deepEqual(workingHoursIn(carried, own), { timeZone: 'America/New_York', days: carried.days })
    assert.deepEqual(workingHoursIn(carried, teamDefault), { timeZone: 'Asia/Tokyo', days: carried.days })
    assert.deepEqual(workingHoursIn(carried, none), { timeZone: 'Asia/Tokyo', days: carried.days })
    assert.deepEqual(workingHoursIn(defaultWorkingWeek(), teamDefault), defaultWorkingHours('Europe/Prague'))
    assert.deepEqual(workingHoursIn({ ...carried, timeZone: 'Mars/Olympus' }, none), defaultWorkingHours('UTC'))
  })

  it('become instants in the person\'s zone, clipped to the range', () => {
    // London is on UTC in November; the range is a Prague Monday and Tuesday.
    const london = defaultWorkingHours('Europe/London')
    assert.deepEqual(iso(workingIntervals(london, at('2026-11-22T23:00:00Z'), at('2026-11-24T23:00:00Z'))), [
      '2026-11-23T09:00:00.000Z/2026-11-23T17:00:00.000Z',
      '2026-11-24T09:00:00.000Z/2026-11-24T17:00:00.000Z',
    ])
    // New York's Friday afternoon reaches into a range that starts at 21:00 UTC.
    const newYork = defaultWorkingHours('America/New_York')
    assert.deepEqual(iso(workingIntervals(newYork, at('2026-11-27T21:00:00Z'), at('2026-11-30T12:00:00Z'))), [
      '2026-11-27T21:00:00.000Z/2026-11-27T22:00:00.000Z',
    ], 'the weekend has no hours, and Monday morning has not begun')
    assert.deepEqual(workingIntervals(london, at('2026-11-23T10:00:00Z'), at('2026-11-23T10:00:00Z')), [])
  })

  it('follow the clocks across a change', () => {
    const prague = defaultWorkingHours('Europe/Prague')
    // Clocks go forward on Sunday 29 March 2026: Friday is UTC+1, Monday UTC+2.
    assert.deepEqual(iso(workingIntervals(prague, at('2026-03-27T00:00:00Z'), at('2026-03-31T00:00:00Z'))), [
      '2026-03-27T08:00:00.000Z/2026-03-27T16:00:00.000Z',
      '2026-03-30T07:00:00.000Z/2026-03-30T15:00:00.000Z',
    ])
    // 02:30 does not exist that night; it lands on the hour after.
    assert.equal(zonedInstant({ year: 2026, month: 3, day: 29 }, 150, 'Europe/Prague').toISOString(), '2026-03-29T01:30:00.000Z')
    assert.equal(zoneOffsetMinutes(at('2026-07-01T12:00:00Z'), 'America/New_York'), -240)
    assert.equal(zoneOffsetMinutes(at('2026-01-01T12:00:00Z'), 'Asia/Kolkata'), 330)
  })
})

describe('time off', () => {
  const entry = (id: string, start: string, end: string) => ({ id, start, end })
  const week = entry('off-aaaaaa', '2026-11-23T00:00:00.000Z', '2026-11-28T00:00:00.000Z')

  it('is a short list of stretches that each end after they start', () => {
    assert.equal(TimeOffSchema.safeParse({ entries: [week] }).success, true)
    assert.deepEqual(parseTimeOff({ entries: [week] }), [week])
    assert.deepEqual(parseTimeOff({ entries: [entry('off-aaaaaa', week.end, week.start)] }), [])
    assert.deepEqual(parseTimeOff({ entries: [entry('off-aaaaaa', week.start, '2028-01-01T00:00:00.000Z')] }), [], 'over a year')
    assert.deepEqual(parseTimeOff({ entries: [week, week] }), [], 'two stretches with one id')
    assert.deepEqual(parseTimeOff({ entries: [{ ...week, reason: 'holiday' }] }), [], 'no reason is kept')
    assert.deepEqual(parseTimeOff(null), [])
    const many = Array.from({ length: TIME_OFF_MAX_ENTRIES + 1 }, (_, index) => ({ ...week, id: `off-${String(index).padStart(6, '0')}` }))
    assert.equal(TimeOffSchema.safeParse({ entries: many }).success, false)
  })

  it('is the person\'s own setting', () => {
    assert.equal(personalOnlySettingRefusal({ key: TIME_OFF_SETTING_KEY, scope: 'user', locked: false, value: { entries: [week] } }), null)
    assert.equal(personalOnlySettingRefusal({ key: TIME_OFF_SETTING_KEY, scope: 'team', locked: false, value: { entries: [week] } })?.reason, 'scope')
    assert.equal(personalOnlySettingRefusal({ key: TIME_OFF_SETTING_KEY, scope: 'user', locked: false, value: [week] })?.reason, 'value')
  })

  it('touching a range is found; adding one drops what ended over a week ago', () => {
    const old = entry('off-old000', '2026-10-01T00:00:00.000Z', '2026-10-05T00:00:00.000Z')
    const next = entry('off-next00', '2026-12-21T00:00:00.000Z', '2026-12-28T00:00:00.000Z')
    assert.deepEqual(timeOffWithin([next, week], at('2026-11-27T12:00:00Z'), at('2026-11-30T00:00:00Z')), [week])
    assert.deepEqual(timeOffWithin([week], at('2026-11-28T00:00:00Z'), at('2026-11-30T00:00:00Z')), [], 'ending at the start is not touching')
    assert.deepEqual(withTimeOffAdded([old, next], week, at('2026-11-20T00:00:00Z')), [week, next])
  })
})

describe('free time together', () => {
  const person = (userId: string, overrides: Partial<TeamCalendarPerson> = {}): TeamCalendarPerson => ({
    userId, displayName: userId, self: false, sharing: 'busy', colour: null, calendar: 'connected', events: [],
    workingHours: defaultWorkingHours('UTC'), timeOff: [], ...overrides,
  })
  const busy = (id: string, start: string, end: string, extra: Partial<TeamCalendarEvent> = {}): TeamCalendarEvent =>
    ({ id, start, end, allDay: false, ...extra })
  const monday = { from: at('2026-11-23T00:00:00Z'), to: at('2026-11-24T00:00:00Z') }

  it('merges, subtracts and intersects stretches of time', () => {
    assert.deepEqual(iso(mergeIntervals([span('2026-11-23T10:00:00Z', '2026-11-23T11:00:00Z'),
      span('2026-11-23T09:00:00Z', '2026-11-23T10:00:00Z'), span('2026-11-23T13:00:00Z', '2026-11-23T14:00:00Z')])), [
      '2026-11-23T09:00:00.000Z/2026-11-23T11:00:00.000Z', '2026-11-23T13:00:00.000Z/2026-11-23T14:00:00.000Z'])
    assert.deepEqual(iso(subtractIntervals([span('2026-11-23T09:00:00Z', '2026-11-23T17:00:00Z')],
      [span('2026-11-23T08:00:00Z', '2026-11-23T10:00:00Z'), span('2026-11-23T12:00:00Z', '2026-11-23T13:00:00Z')])), [
      '2026-11-23T10:00:00.000Z/2026-11-23T12:00:00.000Z', '2026-11-23T13:00:00.000Z/2026-11-23T17:00:00.000Z'])
    assert.deepEqual(iso(intersectIntervals([[span('2026-11-23T09:00:00Z', '2026-11-23T12:00:00Z')],
      [span('2026-11-23T11:00:00Z', '2026-11-23T15:00:00Z')]])), ['2026-11-23T11:00:00.000Z/2026-11-23T12:00:00.000Z'])
    assert.deepEqual(intersectIntervals([]), [])
  })

  it('finds when everyone is working and has nothing on, for long enough', () => {
    const free = findCommonFreeTime({ ...monday, minutes: 60, people: [
      person('a', { events: [busy('1', '2026-11-23T10:30:00.000Z', '2026-11-23T11:30:00.000Z')] }),
      person('b', { events: [busy('2', '2026-11-23T10:00:00.000Z', '2026-11-23T11:00:00.000Z'),
        busy('3', '2026-11-23T14:00:00.000Z', '2026-11-23T15:00:00.000Z')] }),
      // Works from ten, and is away from one.
      person('c', {
        workingHours: { ...defaultWorkingHours('UTC'), days: { ...defaultWorkingHours('UTC').days, mon: { start: '10:00', end: '17:00' } } },
        timeOff: [{ start: '2026-11-23T13:00:00.000Z', end: '2026-11-24T00:00:00.000Z' }],
      }),
    ] })
    assert.deepEqual(iso(free.slots), ['2026-11-23T11:30:00.000Z/2026-11-23T13:00:00.000Z'])
    assert.deepEqual(free.checked, ['a', 'b', 'c'])
    assert.deepEqual(free.unknown, [])
    // Two hours do not fit in an hour and a half.
    assert.deepEqual(findCommonFreeTime({ ...monday, minutes: 120, people: [
      person('a', { events: [busy('1', '2026-11-23T09:00:00.000Z', '2026-11-23T11:30:00.000Z')] }),
      person('b', { events: [busy('2', '2026-11-23T13:00:00.000Z', '2026-11-23T17:00:00.000Z')] }),
    ] }).slots, [])
  })

  it('never counts not knowing as free, and never counts time marked free as busy', () => {
    const free = findCommonFreeTime({ ...monday, minutes: 30, people: [
      person('known', { sharing: 'everything', events: [
        busy('1', '2026-11-23T09:00:00.000Z', '2026-11-23T16:00:00.000Z', { title: 'Workshop' }),
        busy('2', '2026-11-23T16:00:00.000Z', '2026-11-23T16:30:00.000Z', { title: 'Maybe', free: true }),
      ] }),
      person('hidden', { sharing: 'nothing', calendar: 'hidden' }),
      person('broken', { calendar: 'unavailable' }),
      person('none', { calendar: 'not_connected' }),
    ] })
    assert.deepEqual(iso(free.slots), ['2026-11-23T16:00:00.000Z/2026-11-23T17:00:00.000Z'])
    assert.deepEqual(free.checked, ['known'])
    assert.deepEqual(free.unknown, ['hidden', 'broken', 'none'])
    assert.deepEqual(findCommonFreeTime({ ...monday, minutes: 30, people: [person('hidden', { calendar: 'hidden' })] }).slots, [],
      'with nobody to check there is no free time to offer')
  })

  it('uses the fallback hours for somebody who set none, and says who', () => {
    const noHours = person('new', { workingHours: null, events: [busy('1', '2026-11-23T09:00:00.000Z', '2026-11-23T12:00:00.000Z')] })
    const withFallback = findCommonFreeTime({ ...monday, minutes: 60, people: [noHours], fallbackHours: defaultWorkingHours('UTC') })
    assert.deepEqual(iso(withFallback.slots), ['2026-11-23T12:00:00.000Z/2026-11-23T17:00:00.000Z'])
    assert.deepEqual(withFallback.hoursNotSet, ['new'])
    const withNone = findCommonFreeTime({ ...monday, minutes: 60, people: [noHours] })
    assert.deepEqual(iso(withNone.slots), ['2026-11-23T00:00:00.000Z/2026-11-23T09:00:00.000Z', '2026-11-23T12:00:00.000Z/2026-11-24T00:00:00.000Z'])
  })

  it('treats an all-day event and out-of-office time as taken', () => {
    const free = findCommonFreeTime({ ...monday, minutes: 60, people: [
      person('a', { events: [{ id: 'd', start: '2026-11-23', end: '2026-11-24', allDay: true }] }),
    ] })
    assert.deepEqual(free.slots, [])
    const away = findCommonFreeTime({ ...monday, minutes: 60, people: [
      person('a', { events: [busy('o', '2026-11-23T09:00:00.000Z', '2026-11-23T15:00:00.000Z', { away: true })] }),
    ] })
    assert.deepEqual(iso(away.slots), ['2026-11-23T15:00:00.000Z/2026-11-23T17:00:00.000Z'])
  })
})
