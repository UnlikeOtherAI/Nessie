import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  DEFAULT_CALENDAR_VISIBILITY,
  parseCalendarVisibility,
  TeamCalendarQuerySchema,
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
