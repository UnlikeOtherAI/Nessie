import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { personalOnlySettingRefusal } from '../personal-only-settings.js'
import {
  canonicalTimeZone,
  parseTimeZoneSetting,
  TIME_ZONE_SETTING_KEY,
  timeZoneInForce,
  timeZoneSettingRefusal,
} from '../time-zone.js'

// A person's time zone, and the default an organisation or team keeps
// (docs/standards/person-settings.md → "Time zone").
describe('time zone', () => {
  it('is any zone the runtime keeps time in, in its canonical spelling', () => {
    assert.deepEqual(parseTimeZoneSetting({ timeZone: 'Europe/Prague' }), { timeZone: 'Europe/Prague' })
    assert.deepEqual(parseTimeZoneSetting({ timeZone: 'America/New_York', followsDevice: true }),
      { timeZone: 'America/New_York', followsDevice: true })
    assert.equal(parseTimeZoneSetting({ timeZone: 'Mars/Olympus' }), null)
    assert.equal(parseTimeZoneSetting('Europe/Prague'), null, 'a bare string is not the stored shape')
    assert.equal(parseTimeZoneSetting({ timeZone: 'Europe/Prague', extra: 1 }), null)
    assert.equal(canonicalTimeZone('europe/prague'), 'Europe/Prague')
    assert.equal(canonicalTimeZone(' US/Eastern '), 'America/New_York')
    assert.equal(canonicalTimeZone('Mars/Olympus'), null)
  })

  it('is written at every level, never locked, and follows a device only at the person\'s own', () => {
    const write = (scope: 'organization' | 'team' | 'user', locked: boolean, value: unknown) =>
      timeZoneSettingRefusal({ key: TIME_ZONE_SETTING_KEY, scope, locked, value })
    for (const scope of ['organization', 'team', 'user'] as const) {
      assert.equal(write(scope, false, { timeZone: 'Europe/Prague' }), null, `${scope} may keep a zone`)
      assert.equal(write(scope, false, null), null, `${scope} may clear its zone`)
      assert.equal(write(scope, true, { timeZone: 'Europe/Prague' })?.reason, 'value', 'no level locks it')
    }
    assert.equal(write('user', false, { timeZone: 'Europe/Prague', followsDevice: true }), null)
    assert.equal(write('team', false, { timeZone: 'Europe/Prague', followsDevice: true })?.reason, 'value')
    assert.equal(write('user', false, { timeZone: 'Atlantis' })?.reason, 'value')
    // Any other key is not this check's, and the time zone is not a personal-only key.
    assert.equal(timeZoneSettingRefusal({ key: 'person.colour', scope: 'team', locked: true, value: 1 }), null)
    assert.equal(personalOnlySettingRefusal({ key: TIME_ZONE_SETTING_KEY, scope: 'team', locked: false,
      value: { timeZone: 'Europe/Prague' } }), null)
  })

  it('answers UTC when no level set one, and says which level did', () => {
    assert.deepEqual(timeZoneInForce({ value: null, setAtScope: null }),
      { timeZone: 'UTC', setAtScope: null, followsDevice: false })
    assert.deepEqual(timeZoneInForce({ value: { timeZone: 'Europe/Prague', followsDevice: true }, setAtScope: 'user' }),
      { timeZone: 'Europe/Prague', setAtScope: 'user', followsDevice: true })
    assert.deepEqual(timeZoneInForce({ value: { timeZone: 'Asia/Tokyo' }, setAtScope: 'team' }),
      { timeZone: 'Asia/Tokyo', setAtScope: 'team', followsDevice: false })
    assert.deepEqual(timeZoneInForce({ value: { timeZone: 'Mars/Olympus' }, setAtScope: 'user' }),
      { timeZone: 'UTC', setAtScope: null, followsDevice: false }, 'a row that does not parse is no zone')
  })
})
