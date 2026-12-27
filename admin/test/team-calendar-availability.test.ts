import assert from 'node:assert/strict'
import test from 'node:test'
import { defaultWorkingHours, type TeamCalendarEvent, type TeamCalendarPerson } from '@nessie/schemas'

import {
  clockDifferenceHours, DEFAULT_VISIBLE_HOURS, layoutAvailability, layoutFreeSlots, nowPosition, othersInMeeting,
  personNow, visibleHoursFor, zonePlace,
} from '../src/components/features/team-calendar/availability'
import { guestAddressesOf, peopleOfParam } from '../src/components/features/team-calendar/calendar-address'
import { teamCalendarKeys } from '../src/facades/team-calendar/keys'
import { sameWeekRange, weekForSelection } from '../src/facades/team-calendar/week-selection'
import {
  addDays, dayKey, dayOfKey, personColours, startOfWeek, WORK_ROTATION_COLOURS,
} from '../src/components/features/team-calendar/days'

// The Calendar page's layout: one lane per person, time across
// (docs/standards/team-calendar.md). Monday 23 November 2026, local time.
const MONDAY = new Date(2026, 10, 23)
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 10, 23 + day, hours, minutes)
const timed = (id: string, start: Date, end: Date, extra: Partial<TeamCalendarEvent> = {}): TeamCalendarEvent => ({
  id, start: start.toISOString(), end: end.toISOString(), allDay: false, ...extra,
})
const person = (userId: string, overrides: Partial<TeamCalendarPerson> = {}): TeamCalendarPerson => ({
  userId, displayName: userId, self: false, sharing: 'busy', colour: null, calendar: 'connected', events: [],
  workingHours: null, timeOff: [], ...overrides,
})
// The zone this test runs in, so working hours line up with the local days above.
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone
const close = (actual: number, expected: number) => assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} is not ${expected}`)

test('a calendar filter can reuse the roster only for the same team and date range', () => {
  const { week } = teamCalendarKeys
  const first = week('sales', 'mon', 'tue')
  assert.ok(sameWeekRange(first, week('sales', 'mon', 'tue', ['a'])))
  assert.ok(!sameWeekRange(first, week('support', 'mon', 'tue')))
  assert.ok(!sameWeekRange(first, week('sales', 'tue', 'wed')))
  assert.ok(!sameWeekRange(first, week('sales', 'mon', 'sun')))
  assert.ok(!sameWeekRange(undefined, first))
})

test('free time waits for added people, while narrowing to people already read is immediate', () => {
  const week = {
    from: at(0, 0).toISOString(), to: at(1, 0).toISOString(), people: [person('a'), person('b')],
    roster: [person('a'), person('b'), person('c')], items: [], calendars: [], mine: [],
  }
  assert.equal(weekForSelection(week, true, ['b']), week)
  assert.equal(weekForSelection(week, true, ['a', 'c']), undefined)
  assert.equal(weekForSelection(week, true, null), undefined)
  assert.equal(weekForSelection(undefined, false, null), undefined)
  // The server can omit a person who no longer belongs to the team.
  assert.equal(weekForSelection(week, false, ['a', 'b', 'former']), week)
})

test('a day shows the working day, widened to the hour by events outside it', () => {
  assert.deepEqual(visibleHoursFor([person('a')], [MONDAY]), DEFAULT_VISIBLE_HOURS)
  const early = person('a', { events: [timed('e', at(0, 6, 30), at(0, 7, 15))] })
  const late = person('b', { events: [timed('l', at(0, 19, 30), at(0, 21, 10))] })
  assert.deepEqual(visibleHoursFor([early, late], [MONDAY]), { from: 6, to: 22 })
  // An event of another day, and an all-day event, widen nothing.
  const elsewhere = person('c', { events: [
    timed('t', at(1, 3), at(1, 4)),
    { id: 'd', start: '2026-11-23', end: '2026-11-24', allDay: true },
  ] })
  assert.deepEqual(visibleHoursFor([elsewhere], [MONDAY]), DEFAULT_VISIBLE_HOURS)
  // Running past midnight shows the day to its end.
  const overnight = person('d', { events: [timed('o', at(0, 22), at(1, 2))] })
  assert.deepEqual(visibleHoursFor([overnight], [MONDAY]), { from: 7, to: 24 })
})

test('a block sits where its time falls in the day, clipped to the hours shown', () => {
  const hours = { from: 8, to: 18 }
  const [row] = layoutAvailability([person('jana', { sharing: 'guests', events: [
    timed('demo', at(0, 10), at(0, 11), { title: 'Demo', location: 'Room 2', guests: ['karel@acme.test'], moreGuests: 3 }),
    timed('early', at(0, 7), at(0, 9)),
    timed('gone', at(0, 19), at(0, 20)),
  ] })], [MONDAY], hours)
  assert.equal(row!.state, 'shown')
  assert.deepEqual(row!.blocks.map((block) => block.key), ['jana:early:0', 'jana:demo:0'], 'a block outside the hours is not drawn')
  const [early, demo] = row!.blocks
  close(early!.left, 0)
  close(early!.width, 10)
  close(demo!.left, 20)
  close(demo!.width, 10)
  assert.equal(demo!.title, 'Demo')
  assert.equal(demo!.location, 'Room 2')
  assert.deepEqual(demo!.guests, ['karel@acme.test'])
  assert.equal(demo!.moreGuests, 3)
  assert.equal(early!.title, undefined, 'a busy block carries no title')
  assert.equal(early!.start.getHours(), 7, 'a clipped block keeps its own times')
})

test('a week gives each day a seventh of the lane', () => {
  const days = Array.from({ length: 7 }, (_, index) => addDays(MONDAY, index))
  const hours = { from: 8, to: 18 }
  const [row] = layoutAvailability([person('petr', { events: [
    timed('mon', at(0, 8), at(0, 13)),
    timed('wed', at(2, 13), at(2, 18)),
    { id: 'trip', start: '2026-11-27', end: '2026-11-29', allDay: true },
  ] })], days, hours)
  const byKey = new Map(row!.blocks.map((block) => [block.key, block]))
  close(byKey.get('petr:mon:0')!.left, 0)
  close(byKey.get('petr:mon:0')!.width, 100 / 7 / 2)
  close(byKey.get('petr:wed:2')!.left, (2 + 0.5) * (100 / 7))
  // Friday and Saturday whole, and nothing on Sunday: the end date is exclusive.
  assert.deepEqual(row!.blocks.filter((block) => block.allDay).map((block) => block.key), ['petr:trip:4', 'petr:trip:5'])
  close(byKey.get('petr:trip:4')!.left, 4 * (100 / 7))
  close(byKey.get('petr:trip:4')!.width, 100 / 7)
  assert.equal(row!.blocks[0]!.allDay, true, 'all-day blocks come first, so timed ones are drawn over them')
})

test('time marked free is free, and out of office and time off are away', () => {
  const [row] = layoutAvailability([person('me', { self: true, sharing: 'everything', events: [
    timed('lunch', at(0, 12), at(0, 13), { title: 'Lunch maybe', free: true }),
    timed('call', at(0, 14), at(0, 15), { title: 'Call' }),
    timed('ooo', at(0, 16), at(0, 18), { away: true }),
  ], timeOff: [{ id: 'off-1', start: at(0, 18).toISOString(), end: at(0, 20).toISOString() }] })], [MONDAY], DEFAULT_VISIBLE_HOURS)
  const kinds = new Map(row!.blocks.map((block) => [block.key, block.kind]))
  assert.equal(kinds.get('me:lunch:0'), 'free')
  assert.equal(kinds.get('me:call:0'), 'busy')
  assert.equal(kinds.get('me:ooo:0'), 'away')
  assert.equal(kinds.get('me:off0:0'), 'away', 'time off entered here is away, with nothing more said')
  assert.equal(row!.blocks[0]!.kind, 'away', 'away lies behind the events of the day')
})

test('outside working hours is shaded, in the reader\'s own time', () => {
  const hours = { from: 7, to: 20 }
  const [row] = layoutAvailability([person('eva', { workingHours: defaultWorkingHours(HERE) })], [MONDAY], hours)
  assert.equal(row!.timeZone, HERE)
  assert.equal(row!.shades.length, 2, 'before nine and after five')
  close(row!.shades[0]!.left, 0)
  close(row!.shades[0]!.width, (2 / 13) * 100)
  close(row!.shades[1]!.left, (10 / 13) * 100)
  close(row!.shades[1]!.width, (3 / 13) * 100)
  // A day the person does not work is shaded whole; nobody without hours is shaded at all.
  const saturday = addDays(MONDAY, 5)
  const [weekend] = layoutAvailability([person('eva', { workingHours: defaultWorkingHours(HERE) })], [saturday], hours)
  close(weekend!.shades[0]!.width, 100)
  assert.deepEqual(layoutAvailability([person('no-hours')], [MONDAY], hours)[0]!.shades, [])
})

test('a calendar that is not shown is a reason, never an empty lane', () => {
  const rows = layoutAvailability([
    person('hidden', { sharing: 'nothing', calendar: 'hidden' }),
    person('none', { calendar: 'not_connected' }),
    person('broken', { calendar: 'unavailable' }),
    person('mine', { self: true, calendar: 'needs_permission' }),
  ], [MONDAY], DEFAULT_VISIBLE_HOURS)
  assert.deepEqual(rows.map((row) => row.state), ['hidden', 'not_connected', 'unavailable', 'needs_permission'])
  assert.ok(rows.every((row) => row.blocks.length === 0 && row.shades.length === 0), 'nothing is made up for them')
  // Hours and time off are the person's to tell the team: drawn whatever the calendar shows.
  const [away] = layoutAvailability([person('tomas', {
    sharing: 'nothing', calendar: 'hidden', workingHours: defaultWorkingHours(HERE),
    timeOff: [{ start: at(0, 12).toISOString(), end: at(0, 20).toISOString() }],
  })], [MONDAY], DEFAULT_VISIBLE_HOURS)
  assert.equal(away!.state, 'hidden')
  assert.deepEqual(away!.blocks.map((block) => block.kind), ['away'])
  assert.equal(away!.shades.length, 2)
  // So is a shift kept in Nessie, with the way to its page. The row stays
  // unknown beside it: never free, only busy while it runs.
  const installer = person('tom', { calendar: 'not_connected', workingHours: defaultWorkingHours(HERE),
    events: [{ ...timed('n0', at(0, 9), at(0, 12)), title: 'Install the kitchen', eventId: 'shift-1', kind: 'shift' }] })
  const [planned] = layoutAvailability([installer], [MONDAY], DEFAULT_VISIBLE_HOURS)
  assert.equal(planned!.state, 'not_connected')
  assert.deepEqual(planned!.blocks.map((block) => [block.kind, block.title, block.eventId]), [['busy', 'Install the kitchen', 'shift-1']])
  assert.deepEqual(personNow(installer, at(0, 10)), { kind: 'busy', until: at(0, 12) })
  assert.equal(personNow(installer, at(0, 14)), null)
})

test('now is a place in the lane only while it is on screen', () => {
  const hours = { from: 8, to: 18 }
  close(nowPosition(at(0, 13), [MONDAY], hours)!, 50)
  assert.equal(nowPosition(at(0, 7, 59), [MONDAY], hours), null)
  assert.equal(nowPosition(at(0, 18), [MONDAY], hours), null)
  assert.equal(nowPosition(at(1, 13), [MONDAY], hours), null)
  const days = Array.from({ length: 7 }, (_, index) => addDays(MONDAY, index))
  close(nowPosition(at(3, 13), days, hours)!, 3.5 * (100 / 7))
})

test('what a person is doing now: away, busy, not working or free, until when', () => {
  const now = at(0, 10, 15)
  const busy = person('a', { events: [
    timed('1', at(0, 10), at(0, 11)), timed('2', at(0, 11), at(0, 11, 30)), timed('3', at(0, 14), at(0, 15)),
  ] })
  assert.deepEqual(personNow(busy, now), { kind: 'busy', until: at(0, 11, 30) }, 'back-to-back meetings are one stretch')
  const freeUntil = person('b', { events: [timed('1', at(0, 9), at(0, 10)), timed('2', at(0, 14), at(0, 15))] })
  assert.deepEqual(personNow(freeUntil, now), { kind: 'free', until: at(0, 14) })
  const tomorrowOnly = person('c', { events: [timed('1', at(1, 9), at(1, 10))] })
  assert.deepEqual(personNow(tomorrowOnly, now), { kind: 'free', until: null })
  const markedFree = person('d', { sharing: 'everything', events: [timed('1', at(0, 10), at(0, 11), { title: 'Maybe', free: true })] })
  assert.deepEqual(personNow(markedFree, now), { kind: 'free', until: null }, 'free time does not make a person busy')
  const allDay = person('e', { events: [{ id: 'd', start: '2026-11-23', end: '2026-11-24', allDay: true }] })
  assert.deepEqual(personNow(allDay, now), { kind: 'busy', until: at(1, 0) })
  assert.equal(personNow(person('f', { calendar: 'unavailable' }), now), null, 'not knowing is never free')
  assert.equal(personNow(person('g', { calendar: 'hidden', sharing: 'nothing' }), now), null)
  assert.deepEqual(personNow(person('g', { calendar: 'hidden', sharing: 'nothing',
    timeOff: [{ start: at(0, 8).toISOString(), end: at(0, 12).toISOString() }] }), now), { kind: 'away', until: at(0, 12) },
  'time off is told whatever the calendar shows')
  // Away wins over a meeting; time off counts as away.
  const away = person('h', {
    events: [timed('1', at(0, 10), at(0, 11))],
    timeOff: [{ start: at(0, 8).toISOString(), end: at(0, 12).toISOString() }],
  })
  assert.deepEqual(personNow(away, now), { kind: 'away', until: at(0, 12) })
  // With working hours: free until the working day ends; before it starts, not working until it does.
  const working = person('i', { workingHours: defaultWorkingHours(HERE) })
  assert.deepEqual(personNow(working, now), { kind: 'free', until: at(0, 17) })
  assert.deepEqual(personNow(working, at(0, 7)), { kind: 'off', until: at(0, 9) })
  assert.deepEqual(personNow(working, at(4, 18)), { kind: 'off', until: at(7, 9) }, 'Friday evening until Monday morning')
})

test('free time together is placed in the lane, a day at a time', () => {
  const hours = { from: 8, to: 18 }
  const days = [MONDAY, addDays(MONDAY, 1)]
  const blocks = layoutFreeSlots([
    { start: at(0, 11, 30), end: at(0, 13) },
    { start: at(0, 17), end: at(1, 10) },
  ], days, hours)
  assert.deepEqual(blocks.map((block) => block.key), ['free:0:0', 'free:1:0', 'free:1:1'])
  close(blocks[0]!.left, 17.5)
  close(blocks[0]!.width, 7.5)
  // The overnight stretch is the last hour of Monday and the first two of Tuesday.
  close(blocks[1]!.left, 45)
  close(blocks[1]!.width, 5)
  close(blocks[2]!.left, 50)
  close(blocks[2]!.width, 10)
  assert.equal(blocks[2]!.start.getHours(), 8, 'each part carries the times it shows')
})

test('a person whose clock differs says where they are and by how much', () => {
  const now = at(0, 12)
  assert.equal(clockDifferenceHours(null, now), null)
  assert.equal(clockDifferenceHours(HERE, now), null, 'the same clock says nothing')
  const kolkata = clockDifferenceHours('Asia/Kolkata', now)
  const utc = clockDifferenceHours('UTC', now)
  if (kolkata !== null && utc !== null) close(kolkata - utc, 5.5)
  assert.equal(zonePlace('America/New_York'), 'New York')
  assert.equal(zonePlace('Europe/London'), 'London')
  assert.equal(zonePlace('UTC'), 'UTC')
})

test('the address names people only by ids; anything else means everyone', () => {
  const a = '11111111-1111-4111-8111-111111111111'
  const b = '22222222-2222-4222-8222-222222222222'
  assert.deepEqual(peopleOfParam(`${a},${b.toUpperCase()},${a}`), [a, b])
  assert.equal(peopleOfParam(null), null)
  assert.equal(peopleOfParam(''), null)
  assert.equal(peopleOfParam('everyone,../etc'), null)
  assert.deepEqual(peopleOfParam(`nonsense, ${a}`), [a])
})

test('a guests field is addresses separated by commas, semicolons or lines, each once', () => {
  assert.deepEqual(guestAddressesOf('jana@acme.test, petr@acme.test;\nJANA@acme.test  eva@acme.test'),
    ['jana@acme.test', 'petr@acme.test', 'eva@acme.test'])
  assert.deepEqual(guestAddressesOf('  '), [])
})

test('days: a date key names a real local day, and a week starts on Monday', () => {
  assert.equal(dayKey(dayOfKey('2026-11-23')!), '2026-11-23')
  assert.equal(dayOfKey('2026-02-30'), null)
  assert.equal(dayOfKey('today'), null)
  assert.equal(dayKey(startOfWeek(new Date(2026, 10, 29, 23))), '2026-11-23')
})

test('a team larger than a family takes its colours from the whole palette, chosen ones first kept', () => {
  const roster = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((userId) => ({ userId, colour: null }))
  roster[1] = { userId: 'b', colour: 'green' as never }
  const colours = personColours(roster, WORK_ROTATION_COLOURS)
  assert.equal(colours.get('b'), 'green')
  assert.deepEqual(['a', 'c', 'd', 'e', 'f', 'g'].map((id) => colours.get(id)), ['blue', 'violet', 'orange', 'pink', 'sun', 'blue'])
})

test("a shift's journey keeps the way it goes: it carries the shift's name", () => {
  const [row] = layoutAvailability([person('petr', { events: [
    timed('there', at(0, 7), at(0, 8), { title: 'Roof install', leg: 'there' }),
    timed('shift', at(0, 8), at(0, 16), { title: 'Roof install' }),
  ] })], [MONDAY], DEFAULT_VISIBLE_HOURS)
  assert.deepEqual(row!.blocks.map((block) => [block.id, block.leg]), [['there', 'there'], ['shift', undefined]])
})

test('one meeting on several rows names the other people in it, in row order', () => {
  const demo = (id: string) => timed(id, at(0, 10), at(0, 11), { title: 'Demo', meeting: 'm1' })
  const rows = layoutAvailability([
    person('jana', { sharing: 'guests', events: [demo('a'), timed('alone', at(0, 13), at(0, 14), { title: 'Focus' })] }),
    person('petr', { sharing: 'everything', events: [demo('b')] }),
    // A busy block is never told to be the same meeting: its owner shows no title.
    person('lucie', { events: [timed('c', at(0, 10), at(0, 11))] }),
    person('marek', { sharing: 'everything', events: [demo('d')] }),
  ], [MONDAY], DEFAULT_VISIBLE_HOURS)
  const [jana, , lucie] = rows
  const shared = jana!.blocks.find((block) => block.title === 'Demo')!
  assert.equal(shared.meeting, 'm1')
  assert.deepEqual(othersInMeeting(rows, shared, 'jana').map((row) => row.userId), ['petr', 'marek'])
  assert.deepEqual(othersInMeeting(rows, jana!.blocks.find((block) => block.title === 'Focus')!, 'jana'), [])
  assert.deepEqual(othersInMeeting(rows, lucie!.blocks[0]!, 'lucie'), [], 'a block with no meeting matches nobody')
})
