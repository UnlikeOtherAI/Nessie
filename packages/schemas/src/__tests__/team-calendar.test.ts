import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  DEFAULT_CALENDAR_VISIBILITY,
  parseCalendarVisibility,
  TEAM_CALENDAR_MAX_PEOPLE,
  TeamCalendarQuerySchema,
  teamCalendarPeopleOf,
} from '../team-calendar.js'

describe('calendar visibility', () => {
  it('shows busy when the person never chose', () => {
    assert.equal(DEFAULT_CALENDAR_VISIBILITY, 'busy')
    assert.equal(parseCalendarVisibility(undefined, false), 'busy')
  })

  it('reads each stored choice as it is', () => {
    assert.equal(parseCalendarVisibility('everything', true), 'everything')
    assert.equal(parseCalendarVisibility('busy', true), 'busy')
    assert.equal(parseCalendarVisibility('nothing', true), 'nothing')
  })

  it('shows nothing for a stored value it cannot read', () => {
    assert.equal(parseCalendarVisibility('Everything', true), 'nothing')
    assert.equal(parseCalendarVisibility(null, true), 'nothing')
    assert.equal(parseCalendarVisibility({ value: 'everything' }, true), 'nothing')
  })
})

describe('team calendar people', () => {
  const range = { from: '2026-11-16T00:00:00Z', to: '2026-11-23T00:00:00Z' }
  const a = '11111111-1111-4111-8111-111111111111'
  const b = '22222222-2222-4222-8222-222222222222'

  it('names nobody when absent, which reads everyone', () => {
    assert.equal(teamCalendarPeopleOf(TeamCalendarQuerySchema.parse(range)), null)
  })

  it('takes user ids, lower-cased and without repeats', () => {
    const query = TeamCalendarQuerySchema.parse({ ...range, people: `${a},${b.toUpperCase()},${a}` })
    assert.deepEqual(teamCalendarPeopleOf(query), [a, b])
  })

  it('refuses anything that is not a list of ids, and more than the most people', () => {
    for (const people of ['', 'everyone', `${a},`, `${a} ${b}`, `${a};drop`]) {
      assert.equal(TeamCalendarQuerySchema.safeParse({ ...range, people }).success, false, people)
    }
    const many = Array.from({ length: TEAM_CALENDAR_MAX_PEOPLE + 1 }, () => a).join(',')
    assert.equal(TeamCalendarQuerySchema.safeParse({ ...range, people: many }).success, false)
  })
})

describe('team calendar range', () => {
  it('takes a week', () => {
    assert.equal(TeamCalendarQuerySchema.safeParse({
      from: '2026-11-16T00:00:00+01:00', to: '2026-11-23T00:00:00+01:00',
    }).success, true)
  })

  it('refuses an empty, backwards or overlong range', () => {
    for (const range of [
      { from: '2026-11-16T00:00:00Z', to: '2026-11-16T00:00:00Z' },
      { from: '2026-11-23T00:00:00Z', to: '2026-11-16T00:00:00Z' },
      { from: '2026-11-01T00:00:00Z', to: '2026-12-03T00:00:00Z' },
      { from: '2026-11-16', to: '2026-11-23' },
    ]) {
      assert.equal(TeamCalendarQuerySchema.safeParse(range).success, false, JSON.stringify(range))
    }
  })
})
