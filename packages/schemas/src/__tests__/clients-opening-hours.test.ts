import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { ClientCalendarDateSchema, ClientOpeningHoursSchema, clientHoursForDate, emptyClientOpeningHours,
  type ClientHoursDay } from '../clients-opening-hours.js'

const closed: ClientHoursDay = { state: 'closed', intervals: [] }
const interval = (start: number, end: number, endDayOffset: 0 | 1 = 0): ClientHoursDay => ({
  state: 'intervals', intervals: [{ start, end, endDayOffset }],
})

test('unknown, closed and all day remain distinct; time zone changes retain wall times', () => {
  const hours = emptyClientOpeningHours('Europe/London')
  hours.weekly.tue = closed
  hours.weekly.wed = { state: 'all_day', intervals: [] }
  hours.weekly.thu = interval(540, 1020)
  assert.equal(clientHoursForDate(hours, '2026-09-28').state, 'unknown')
  assert.equal(clientHoursForDate(hours, '2026-09-29').state, 'closed')
  assert.deepEqual(clientHoursForDate(hours, '2026-09-30').intervals, [{ start: 0, end: 1440 }])
  const changed = ClientOpeningHoursSchema.parse({ ...hours, timeZone: 'America/New_York' })
  assert.deepEqual(changed.weekly.thu, hours.weekly.thu)
})

test('dated closure cuts the previous Sunday overnight tail', () => {
  const hours = emptyClientOpeningHours('Europe/London')
  hours.weekly.sun = interval(1320, 120, 1)
  hours.weekly.mon = interval(480, 1080)
  assert.deepEqual(clientHoursForDate(hours, '2026-09-28').intervals,
    [{ start: 0, end: 120 }, { start: 480, end: 1080 }])
  hours.exceptions.push({ date: '2026-09-28', hours: closed })
  const parsed = ClientOpeningHoursSchema.parse(hours)
  assert.deepEqual(clientHoursForDate(parsed, '2026-09-28'), { state: 'closed', intervals: [], exceptional: true })
})

test('half-open adjacent intervals are allowed; overlaps and invalid durations are refused', () => {
  const hours = emptyClientOpeningHours('UTC')
  hours.weekly.mon = { state: 'intervals', intervals: [
    { start: 540, end: 720, endDayOffset: 0 }, { start: 720, end: 1020, endDayOffset: 0 },
  ] }
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, true)
  hours.weekly.mon.intervals[1]!.start = 719
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, false)
  hours.weekly.mon = interval(600, 600)
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, false)
  hours.weekly.mon = interval(540, 600, 1)
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, false)
})

test('week boundary overlap is refused and a midnight boundary is allowed', () => {
  const hours = emptyClientOpeningHours('UTC')
  hours.weekly.sun = interval(1320, 120, 1)
  hours.weekly.mon = interval(60, 600)
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, false)
  hours.weekly.mon = interval(120, 600)
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, true)
})

test('exceptions replace the entire day; their outgoing tail cannot overlap regular hours', () => {
  const hours = emptyClientOpeningHours('Europe/London')
  hours.weekly.tue = interval(60, 540)
  hours.exceptions.push({ date: '2026-09-28', hours: interval(1320, 120, 1) })
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, false)
  hours.exceptions.push({ date: '2026-09-29', hours: interval(300, 600) })
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, true)
  assert.deepEqual(clientHoursForDate(hours, '2026-09-29').intervals, [{ start: 300, end: 600 }])
})

test('invalid calendar dates, zones, duplicate exceptions and contradictory states are refused', () => {
  assert.equal(ClientCalendarDateSchema.safeParse('2026-02-29').success, false)
  assert.equal(ClientCalendarDateSchema.safeParse('2028-02-29').success, true)
  assert.equal(ClientCalendarDateSchema.safeParse('2026-04-31').success, false)
  const hours = emptyClientOpeningHours('Guess/Nowhere')
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, false)
  hours.timeZone = 'UTC'
  hours.exceptions.push({ date: '2026-04-31', hours: closed })
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, false)
  hours.exceptions = []
  hours.exceptions.push({ date: '2026-09-28', hours: closed }, { date: '2026-09-28', hours: closed })
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, false)
  hours.exceptions = []
  hours.weekly.mon = { ...interval(60, 120), state: 'closed' }
  assert.equal(ClientOpeningHoursSchema.safeParse(hours).success, false)
})

test('DST transitions stay local schedules rather than converted UTC events', () => {
  const hours = emptyClientOpeningHours('Europe/London')
  hours.weekly.sun = interval(60, 180)
  for (const date of ['2026-03-29', '2026-10-25']) {
    assert.deepEqual(clientHoursForDate(ClientOpeningHoursSchema.parse(hours), date).intervals,
      [{ start: 60, end: 180 }])
  }
})
