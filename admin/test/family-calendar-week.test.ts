import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { NessieEventWriteSchema, type NessieCalendar, type NessieCalendarEvent, type TeamCalendarPerson,
  type TeamCalendarWeek } from '@nessie/schemas'

import { addDays, dayKey, personColours, startOfWeek, weekDays } from '../src/components/features/team-calendar/days'
import {
  clashesOf, coverageOf, dayFor, dayPartOf, dayPeople, dueInstant, emptyEntryDraft, entryDraftOf, entryIsFor,
  entryOpens, entryWriteOf, familyCalendarOf, familyPeopleOf, hourAfter, layoutWeek, minutesOf, nextHour,
  rangeStartFor, youngMoments,
} from '../src/family/calendar/week'

// Monday 16 November 2026, local time.
const MONDAY = new Date(2026, 10, 16)
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 10, 16 + day, hours, minutes).toISOString()

const person = (userId: string, overrides: Partial<TeamCalendarPerson> = {}): TeamCalendarPerson => ({
  userId, displayName: userId, self: false, sharing: 'busy', colour: null, calendar: 'connected', events: [],
  workingHours: null, timeOff: [], ...overrides,
})

const week = (
  people: TeamCalendarPerson[], items: TeamCalendarWeek['items'] = [], calendars: NessieCalendar[] = [],
): TeamCalendarWeek => ({
  from: MONDAY.toISOString(), to: addDays(MONDAY, 7).toISOString(), people, items, calendars,
  roster: people.map(({ colour, displayName, self, userId }) => ({ colour, displayName, self, userId })),
})

const kept = (id: string, overrides: Partial<NessieCalendarEvent> = {}): NessieCalendarEvent => ({
  id, calendarId: 'family', title: id, start: at(0, 9), end: at(0, 10), allDay: false, away: false, everyone: true,
  attendees: [], ...overrides,
})
const calendar = (overrides: Partial<NessieCalendar> = {}): NessieCalendar => ({
  id: 'family', kind: 'team', name: 'Carter', projectId: null, mine: false, canChange: true, events: [], ...overrides,
})

test('a week starts on the local Monday, whatever day it is asked from', () => {
  assert.equal(dayKey(startOfWeek(new Date(2026, 10, 22, 23, 30))), '2026-11-16')
  assert.equal(dayKey(startOfWeek(new Date(2026, 10, 16, 0, 0))), '2026-11-16')
  assert.deepEqual(weekDays(MONDAY).map(dayKey), [
    '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22',
  ])
})

test('three people: everything shows its title, busy shows a block, nothing shows nothing', () => {
  const laid = layoutWeek(week([
    person('mum', { self: true, sharing: 'everything', events: [{ id: 'a', start: at(1, 9), end: at(1, 10), allDay: false, title: 'Dentist', location: 'High St' }] }),
    person('dad', { sharing: 'busy', events: [{ id: 'e0', start: at(1, 15), end: at(1, 16), allDay: false }] }),
    person('gran', { sharing: 'nothing', calendar: 'hidden', events: [] }),
  ]), weekDays(MONDAY))
  const tuesday = laid[1]!
  assert.equal(tuesday.entries.length, 2)
  assert.equal(tuesday.entries[0]!.title, 'Dentist')
  assert.equal(tuesday.entries[0]!.location, 'High St')
  assert.equal(tuesday.entries[1]!.title, undefined, 'a busy block carries no title')
  assert.ok(laid.every((day) => day.entries.every((entry) => entry.userId !== 'gran')))
})

test('an entry the server also puts on each named row is drawn once, and clashes with nothing', () => {
  const ballet = kept('ballet', { everyone: false, attendees: ['tom'], start: at(1, 16), end: at(1, 17) })
  const mine = kept('run', { calendarId: 'own', start: at(1, 8), end: at(1, 9), attendees: [] })
  const laid = layoutWeek(week([
    // The reader's own calendar answers with the entry's own id, a named person's row with `eventId`.
    person('mum', { self: true, events: [{ id: 'run', start: at(1, 8), end: at(1, 9), allDay: false, title: 'run' }] }),
    person('tom', { calendar: 'not_connected', events: [
      { id: 'n0', eventId: 'ballet', kind: 'event', start: at(1, 16), end: at(1, 17), allDay: false, title: 'ballet', people: ['tom'] },
    ] }),
  ], [], [calendar({ events: [ballet] }), calendar({ id: 'own', kind: 'person', mine: true, events: [mine] })]), weekDays(MONDAY))
  assert.deepEqual(laid[1]!.entries.map((entry) => [entry.key, entry.userId]), [['entry:run', 'mum'], ['entry:ballet', 'tom']])
  assert.equal(laid[1]!.clashes, 0)
})

test('one person double-booked is a clash; two people at the same time are not', () => {
  const laid = layoutWeek(week([
    person('mum', { events: [
      { id: 'a', start: at(2, 17), end: at(2, 18), allDay: false },
      { id: 'b', start: at(2, 17, 30), end: at(2, 19), allDay: false },
    ] }),
    person('dad', { events: [{ id: 'c', start: at(2, 17), end: at(2, 18), allDay: false }] }),
  ]), weekDays(MONDAY))
  const wednesday = laid[2]!
  assert.equal(wednesday.clashes, 2)
  assert.deepEqual(wednesday.entries.filter((entry) => entry.clash).map((entry) => entry.userId), ['mum', 'mum'])
})

test('an all-day event covers each of its days; back-to-back events do not clash', () => {
  const laid = layoutWeek(week([
    person('mum', { events: [
      { id: 'trip', start: '2026-11-19', end: '2026-11-21', allDay: true, title: 'Away' },
      { id: 'a', start: at(0, 9), end: at(0, 10), allDay: false },
      { id: 'b', start: at(0, 10), end: at(0, 11), allDay: false },
    ] }),
  ]), weekDays(MONDAY))
  assert.equal(laid[0]!.clashes, 0)
  assert.deepEqual(laid.map((day) => day.entries.some((entry) => entry.title === 'Away')),
    [false, false, false, true, true, false, false])
})

test('a dated item shows on its day like an event, in its person\'s colour or the family\'s', () => {
  const laid = layoutWeek(week([person('mum'), person('tom')], [
    { id: 'swim', title: 'Swimming', due: at(3, 17), assigneeUserId: 'tom', done: false, projectId: null },
    { id: 'bins', title: 'Bins out', due: at(4, 0), assigneeUserId: null, done: true, projectId: null },
    { id: 'gone', title: 'Old', due: at(4, 0), assigneeUserId: 'someone-who-left', done: false, projectId: null },
  ]), weekDays(MONDAY))
  const swim = laid[3]!.entries[0]!
  assert.equal(swim.kind, 'item')
  assert.equal(swim.userId, 'tom')
  assert.equal(swim.allDay, false)
  const friday = laid[4]!.entries
  assert.equal(friday.find((entry) => entry.title === 'Bins out')?.allDay, true, 'an item at midnight is a day\'s item')
  assert.equal(friday.find((entry) => entry.title === 'Bins out')?.done, true)
  assert.equal(friday.find((entry) => entry.title === 'Old')?.userId, null, 'someone outside the family draws as the family')
})

test('an entry of the family calendar is for everyone, for one person or for several', () => {
  const laid = layoutWeek(week([person('mum', { self: true }), person('tom'), person('ella')], [], [
    calendar({ events: [
      kept('dinner', { start: at(0, 18), end: at(0, 19) }),
      kept('swimming', { everyone: false, attendees: ['tom'], start: at(0, 16), end: at(0, 17) }),
      kept('dentist', { everyone: false, attendees: ['tom', 'ella', 'someone-who-left'], start: at(0, 9), end: at(0, 10) }),
      kept('trip', { allDay: true, start: new Date(2026, 10, 19).toISOString(), end: new Date(2026, 10, 21).toISOString() }),
    ] }),
    calendar({ id: 'mine', kind: 'person', name: null, mine: true, events: [kept('run', { calendarId: 'mine', everyone: false })] }),
  ]), weekDays(MONDAY))
  const monday = Object.fromEntries(laid[0]!.entries.map((entry) => [entry.title, entry]))
  assert.equal(monday.dinner!.kind, 'entry')
  assert.equal(monday.dinner!.userId, null)
  assert.equal(monday.dinner!.people, undefined, 'everyone names nobody')
  assert.equal(monday.swimming!.userId, 'tom')
  assert.deepEqual(monday.dentist!.people, ['tom', 'ella'], 'someone outside the family is not drawn')
  assert.equal(monday.run!.userId, 'mum', 'a person\'s own calendar is theirs')
  // Who sees what on their own Home.
  assert.deepEqual(['dinner', 'swimming', 'dentist', 'run'].map((title) => entryIsFor(monday[title]!, 'ella')),
    [true, false, true, false])
  // A kept entry opens to be changed; a busy block has nothing more to show.
  assert.equal(entryOpens(monday.dinner!), true)
  assert.equal(entryOpens({ ...monday.dinner!, kind: 'event', title: undefined }), false)
  // Whole days cover each of them; two of one person's at once still clash.
  assert.deepEqual(laid.map((day) => day.entries.some((entry) => entry.title === 'trip')),
    [false, false, false, true, true, false, false])
  assert.equal(monday.swimming!.clash, false)
  assert.equal(monday.swimming!.source?.calendar.id, 'family')
})

test('the family adds to its own oldest calendar that the reader may change', () => {
  assert.equal(familyCalendarOf(undefined), null)
  assert.equal(familyCalendarOf(week([], [], [calendar({ kind: 'person', mine: true })])), null)
  assert.equal(familyCalendarOf(week([], [], [calendar({ id: 'locked', canChange: false }), calendar({ id: 'second' }),
    calendar({ id: 'third' })]))?.id, 'second')
})

test('the entry form writes a whole day, a time, a sleepover and several days', () => {
  const TOM = '00000000-0000-4000-8000-000000000001'
  const draft = (change: object) => ({
    ...emptyEntryDraft('2026-11-19'), title: ' Swimming ', whoChosen: true, ...change,
  })
  const write = (change: object) => {
    const result = entryWriteOf(draft(change))
    assert.ok('event' in result, JSON.stringify(result))
    assert.equal(NessieEventWriteSchema.safeParse(result.event).success, true)
    return result.event
  }
  const local = (day: number, hours = 0, minutes = 0) => new Date(2026, 10, day, hours, minutes).toISOString()
  // No time: the whole day, for everyone.
  assert.deepEqual(write({}), { allDay: true, attendees: [], away: false, end: local(20), everyone: true,
    start: local(19), title: 'Swimming' })
  // A start alone lasts an hour; named people are not everyone.
  const timed = write({ start: '16:30', people: [TOM], location: ' Pool ' })
  assert.deepEqual([timed.start, timed.end, timed.everyone, timed.attendees, timed.location],
    [local(19, 16, 30), local(19, 17, 30), false, [TOM], 'Pool'])
  // An end before the start is the morning after.
  assert.equal(write({ start: '18:00', end: '09:00' }).end, local(20, 9))
  // Several days: whole days to the midnight after the last, or a time on the last day.
  assert.equal(write({ lastDay: '2026-11-21' }).end, local(22))
  assert.equal(write({ lastDay: '2026-11-21', start: '08:00', end: '17:00' }).end, local(21, 17))
  // What cannot be written says which field to look at.
  const problem = (change: object) => entryWriteOf(draft(change))
  assert.deepEqual(problem({ title: '  ' }), { problem: 'title' })
  assert.deepEqual(problem({ day: '' }), { problem: 'day' })
  assert.deepEqual(problem({ lastDay: '2026-11-18' }), { problem: 'lastDay' })
  assert.deepEqual(problem({ start: 'soon' }), { problem: 'time' })
  assert.deepEqual(problem({ lastDay: '2026-11-19', start: '18:00', end: '09:00' }), { problem: 'time' })
  // An entry opened to be changed reads back as it was written.
  for (const change of [{}, { start: '16:30', end: '17:15', people: [TOM] }, { start: '18:00', end: '09:00' },
    { lastDay: '2026-11-21' }, { lastDay: '2026-11-21', start: '08:00', end: '17:00', notes: 'Bring boots' }]) {
    const event = write(change)
    const again = entryWriteOf(entryDraftOf(kept('x', { ...event, title: event.title })))
    assert.deepEqual('event' in again ? again.event : again, event, JSON.stringify(change))
  }
})

test('an item added with no time lands at local midnight of its day', () => {
  assert.equal(dueInstant('2026-11-19', '')?.getTime(), new Date(2026, 10, 19).getTime())
  assert.equal(dueInstant('2026-11-19', '17:30')?.getTime(), new Date(2026, 10, 19, 17, 30).getTime())
  assert.equal(dueInstant('', ''), null)
})

test('who an entry is for is never filled in silently', () => {
  const TOM = '00000000-0000-4000-8000-000000000001'
  // Nobody was chosen: the form waits, whatever else is filled in.
  assert.deepEqual(entryWriteOf({ ...emptyEntryDraft('2026-11-19'), title: 'Swimming' }), { problem: 'who' })
  // The page was showing Tom's week: the entry starts as his.
  const toms = entryWriteOf({ ...emptyEntryDraft('2026-11-19', TOM), title: 'Swimming' })
  assert.ok('event' in toms)
  assert.deepEqual([toms.event.everyone, toms.event.attendees], [false, [TOM]])
  // Everyone is an answer too, once somebody gives it.
  const everyone = entryWriteOf({ ...emptyEntryDraft('2026-11-19'), title: 'Swimming', whoChosen: true })
  assert.ok('event' in everyone)
  assert.equal(everyone.event.everyone, true)
  // An entry that is there was answered when it was made.
  assert.equal(entryDraftOf(kept('x')).whoChosen, true)
})

test('a time is offered from the next hour, and ends an hour later', () => {
  assert.equal(nextHour(new Date(2026, 10, 19, 14, 20)), '15:00')
  assert.equal(nextHour(new Date(2026, 10, 19, 23, 40)), '23:00')
  assert.equal(hourAfter('15:00'), '16:00')
  assert.equal(hourAfter('09:30'), '10:30')
  assert.equal(hourAfter('23:15'), '23:59')
  assert.equal(hourAfter(''), '')
})

test('a clash names the person, the two entries and the time they share', () => {
  const TOM = '00000000-0000-4000-8000-000000000001'
  const MIA = '00000000-0000-4000-8000-000000000002'
  const laid = layoutWeek(week([person(TOM, { self: true }), person(MIA)], [], [calendar({ events: [
    kept('football', { everyone: false, attendees: [TOM], start: at(2, 16), end: at(2, 17, 30) }),
    kept('dentist', { everyone: false, attendees: [TOM, MIA], start: at(2, 17), end: at(2, 18) }),
    kept('piano', { everyone: false, attendees: [MIA], start: at(2, 17), end: at(2, 18) }),
    // The whole family's evening names nobody, so it clashes with nothing.
    kept('dinner', { start: at(2, 17), end: at(2, 19) }),
    // A whole day does not clash.
    kept('trip', { everyone: false, attendees: [TOM], start: at(2, 0), end: at(3, 0), allDay: true }),
  ] })]), weekDays(MONDAY))
  const clashes = clashesOf(laid[2]!.entries)
  assert.deepEqual(clashes.map((clash) => [clash.userId, clash.first.title, clash.second.title]), [
    [TOM, 'football', 'dentist'], [MIA, 'dentist', 'piano'],
  ])
  assert.deepEqual([clashes[0]!.start.toISOString(), clashes[0]!.end.toISOString()], [at(2, 17), at(2, 17, 30)])
  // One person's week keeps what is theirs, what they share and the whole family's.
  const toms = dayFor(laid[2]!, TOM)
  assert.deepEqual(toms.entries.map((entry) => entry.title).sort(), ['dentist', 'dinner', 'football', 'trip'])
  assert.equal(dayFor(laid[2]!, null), laid[2])
  // The strip draws each person once, and the whole family once.
  assert.deepEqual(dayPeople(laid[2]!).sort(), [TOM, MIA, 'family'].sort())
  assert.deepEqual(dayPeople(laid[0]!), [])
})

test('an entry stands on a day from its first minute there to its last', () => {
  const when = (...args: Parameters<typeof at>) => new Date(at(...args))
  assert.deepEqual(minutesOf({ end: when(1, 17, 30), start: when(1, 16) }, when(1, 0)), { end: 1050, start: 960 })
  // One that runs over midnight fills each day only as far as that day goes.
  const party = { end: when(2, 1), start: when(1, 22) }
  assert.deepEqual(minutesOf(party, when(1, 0)), { end: 1440, start: 1320 })
  assert.deepEqual(minutesOf(party, when(2, 0)), { end: 60, start: 0 })
})

test('the page says what it covers: connected calendars, and the ones that cannot be read', () => {
  const covered = coverageOf(week([
    person('mum', { self: true, sharing: 'everything' }), person('dad', { calendar: 'unavailable' }),
    person('tom', { calendar: 'not_connected' }), person('gran', { calendar: 'hidden' }),
  ]))
  assert.deepEqual(covered.connected.map((entry) => entry.userId), ['mum'])
  assert.deepEqual(covered.failing.map((entry) => entry.userId), ['dad'])
  assert.deepEqual(coverageOf(undefined), { connected: [], failing: [] })
})

test('the seven days move only when a day is outside them', () => {
  const start = new Date(2026, 10, 19)
  assert.equal(rangeStartFor(start, new Date(2026, 10, 25)), start)
  assert.equal(dayKey(rangeStartFor(start, new Date(2026, 10, 26))), '2026-11-26')
  assert.equal(dayKey(rangeStartFor(start, new Date(2026, 10, 18))), '2026-11-18')
})

test('a young child sees what is on now, what is next and what comes later; never what is over', () => {
  const laid = layoutWeek(week([person('mia', { self: true })], [
    { id: 'job', title: 'Feed the cat', due: at(0, 8), assigneeUserId: 'mia', done: false, projectId: null },
  ], [calendar({ events: [
    kept('breakfast', { start: at(0, 7), end: at(0, 8) }),
    kept('school', { start: at(0, 9), end: at(0, 15) }),
    kept('swimming', { start: at(0, 16), end: at(0, 17) }),
    kept('story', { start: at(0, 19), end: at(0, 19, 30) }),
    kept('grandma', { start: at(0, 0), end: at(1, 0), allDay: true }),
  ] })]), weekDays(MONDAY))
  const moments = youngMoments(laid[0]!.entries, new Date(2026, 10, 16, 10))
  assert.deepEqual(moments.map((moment) => [moment.entry.title, moment.when]), [
    ['grandma', 'allDay'], ['school', 'now'], ['swimming', 'next'], ['story', 'later'],
  ])
  assert.deepEqual([7, 13, 18, 21, 3].map((hour) => dayPartOf(new Date(2026, 10, 16, hour))),
    ['morning', 'afternoon', 'evening', 'night', 'night'])
})

test('a person who chose no colour keeps one of the family colours, in order', () => {
  const colours = personColours(['a', 'b', 'c', 'd', 'e'].map((id) => person(id)))
  assert.deepEqual([...colours.values()], ['blue', 'pink', 'green', 'sun', 'blue'])
})

test('a person who chose a colour is drawn in it, and the turn skips colours somebody chose', () => {
  const colours = personColours([
    person('mum', { colour: 'violet' }), person('dad'), person('tom', { colour: 'blue' }), person('ella'), person('gran'),
  ])
  assert.deepEqual(Object.fromEntries(colours), { mum: 'violet', dad: 'pink', tom: 'blue', ella: 'green', gran: 'sun' })
})

test('a person of the family is the same colour on everybody\'s screen', () => {
  // The server lists the reader first, so two readers get the family in two orders.
  const mums = familyPeopleOf([person('mum', { self: true }), person('dad'), person('tom'), person('ella')])
  const toms = familyPeopleOf([person('tom', { self: true }), person('mum'), person('dad'), person('ella')])
  const colour = (people: typeof mums) => Object.fromEntries([...people].map(([id, entry]) => [id, entry.colour]))
  assert.deepEqual(colour(mums), colour(toms))
  assert.deepEqual(colour(mums), { dad: 'blue', ella: 'pink', mum: 'green', tom: 'sun' })
  assert.equal(mums.get('mum')!.self, true)
  assert.equal(toms.get('mum')!.self, false)
  // A colour somebody chose is theirs, whoever is looking.
  assert.equal(familyPeopleOf([person('tom', { self: true }), person('mum', { colour: 'violet' })]).get('mum')!.colour,
    'violet')
})

test('when everyone else chose the family colours, the turn starts again from them', () => {
  const colours = personColours([
    person('a', { colour: 'blue' }), person('b', { colour: 'pink' }), person('c', { colour: 'green' }),
    person('d', { colour: 'sun' }), person('e'),
  ])
  assert.equal(colours.get('e'), 'blue')
})

test('English and Czech say the same things', () => {
  const read = (language: string) => JSON.parse(readFileSync(
    new URL(`../src/i18n/locales/${language}/family-calendar.json`, import.meta.url), 'utf8')) as Record<string, unknown>
  const keys = (value: unknown, prefix = ''): string[] => typeof value === 'object' && value !== null
    ? Object.entries(value).flatMap(([key, child]) => keys(child, `${prefix}${key}.`))
    : [prefix.slice(0, -1).replace(/_(one|few|many|other)$/, '')]
  assert.deepEqual([...new Set(keys(read('cs')))].sort(), [...new Set(keys(read('en-GB')))].sort())
  // Family words only.
  const english = JSON.stringify(read('en-GB')).toLowerCase()
  for (const word of ['team', 'agent', 'organisation', 'board', 'channel']) {
    assert.equal(english.includes(word), false, word)
  }
})
