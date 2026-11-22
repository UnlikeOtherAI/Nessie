import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import type { TeamCalendarPerson, TeamCalendarWeek } from '@nessie/schemas'

import { addDays, dayKey, personColours, startOfWeek, weekDays } from '../src/components/features/team-calendar/days'
import { dueInstant, layoutWeek, personLine } from '../src/family/calendar/week'

// Monday 16 November 2026, local time.
const MONDAY = new Date(2026, 10, 16)
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 10, 16 + day, hours, minutes).toISOString()

const person = (userId: string, overrides: Partial<TeamCalendarPerson> = {}): TeamCalendarPerson => ({
  userId, displayName: userId, self: false, sharing: 'busy', colour: null, calendar: 'connected', events: [],
  workingHours: null, timeOff: [], ...overrides,
})

const week = (people: TeamCalendarPerson[], items: TeamCalendarWeek['items'] = []): TeamCalendarWeek => ({
  from: MONDAY.toISOString(), to: addDays(MONDAY, 7).toISOString(), roster: [], people, items,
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

test('an item added with no time lands at local midnight of its day', () => {
  assert.equal(dueInstant('2026-11-19', '')?.getTime(), new Date(2026, 10, 19).getTime())
  assert.equal(dueInstant('2026-11-19', '17:30')?.getTime(), new Date(2026, 10, 19, 17, 30).getTime())
  assert.equal(dueInstant('', ''), null)
})

test('every state that is not a drawn week is one quiet line', () => {
  assert.equal(personLine(person('a')), null)
  assert.equal(personLine(person('a', { calendar: 'not_connected' })), 'notConnected')
  assert.equal(personLine(person('a', { calendar: 'hidden', sharing: 'nothing' })), 'hidden')
  assert.equal(personLine(person('a', { calendar: 'unavailable' })), 'unavailable')
  assert.equal(personLine(person('a', { calendar: 'needs_permission' })), 'needsPermission')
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
