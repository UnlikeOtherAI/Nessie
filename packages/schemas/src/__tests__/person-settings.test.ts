import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  FORM_OF_ADDRESS_MAX_LENGTH,
  FORM_OF_ADDRESS_SETTING_KEY,
  FormOfAddressSchema,
  PERSON_COLOUR_SETTING_KEY,
  PERSON_COLOURS,
  parseFormOfAddress,
  parsePersonColour,
} from '../person-settings.js'
import { isPersonalOnlySettingKey, personalOnlySettingRefusal } from '../personal-only-settings.js'
import { CALENDAR_VISIBILITY_SETTING_KEY } from '../team-calendar.js'
import { FIRST_RUN_SETTING_KEY } from '../person-first-run.js'

describe('a person\'s colour', () => {
  it('is one of a closed palette of six', () => {
    assert.deepEqual([...PERSON_COLOURS], ['orange', 'blue', 'green', 'violet', 'pink', 'sun'])
    for (const colour of PERSON_COLOURS) assert.equal(parsePersonColour(colour), colour)
  })

  it('is no colour when none was chosen or the row cannot be read', () => {
    for (const stored of [undefined, null, 'Blue', 'magenta', '#ff0000', { colour: 'blue' }, 3]) {
      assert.equal(parsePersonColour(stored), null, JSON.stringify(stored))
    }
  })
})

describe('what agents call a person', () => {
  it('takes their own words in any language, up to the limit', () => {
    for (const value of ['Tom', 'Mrs Carter', 'Paní Nováková', 'Jirka', '小明', 'x'.repeat(FORM_OF_ADDRESS_MAX_LENGTH)]) {
      assert.equal(parseFormOfAddress(value), value)
    }
  })

  it('refuses what is not one plain line', () => {
    for (const value of ['', ' Tom', 'Tom ', 'Tom\nnew line', 'Tom\tTab', `Tom${String.fromCharCode(0x2028)}x`,
      'x'.repeat(FORM_OF_ADDRESS_MAX_LENGTH + 1), 42, null]) {
      assert.equal(FormOfAddressSchema.safeParse(value).success, false, JSON.stringify(value))
      assert.equal(parseFormOfAddress(value), null)
    }
  })
})

describe('personal-only settings', () => {
  const keys = [CALENDAR_VISIBILITY_SETTING_KEY, PERSON_COLOUR_SETTING_KEY, FORM_OF_ADDRESS_SETTING_KEY,
    FIRST_RUN_SETTING_KEY]
  const valid: Record<string, unknown> = {
    [CALENDAR_VISIBILITY_SETTING_KEY]: 'busy', [PERSON_COLOUR_SETTING_KEY]: 'violet', [FORM_OF_ADDRESS_SETTING_KEY]: 'Tom',
    [FIRST_RUN_SETTING_KEY]: { steps: { welcome: 'done', email: 'later' } },
  }

  it('are exactly the calendar choice, the colour, the form of address and the first run', () => {
    for (const key of keys) assert.equal(isPersonalOnlySettingKey(key), true)
    for (const key of ['team.interface', 'browser.homepage', 'agentAvatar.style', 'toString', '__proto__']) {
      assert.equal(isPersonalOnlySettingKey(key), false, key)
      assert.equal(personalOnlySettingRefusal({ key, scope: 'organization', locked: true, value: 1 }), null)
    }
  })

  it('refuse an organisation row, a team row and a lock, whatever the value', () => {
    for (const key of keys) {
      for (const input of [
        { scope: 'organization' as const, locked: false }, { scope: 'team' as const, locked: false },
        { scope: 'organization' as const, locked: true }, { scope: 'user' as const, locked: true },
      ]) {
        assert.equal(personalOnlySettingRefusal({ key, ...input, value: valid[key] })?.reason, 'scope', `${key} ${JSON.stringify(input)}`)
      }
    }
  })

  it('take the person\'s own valid value, or a clear, and refuse anything else', () => {
    for (const key of keys) {
      assert.equal(personalOnlySettingRefusal({ key, scope: 'user', locked: false, value: valid[key] }), null)
      assert.equal(personalOnlySettingRefusal({ key, scope: 'user', locked: false, value: null }), null)
      assert.equal(personalOnlySettingRefusal({ key, scope: 'user', locked: false, value: { nested: true } })?.reason, 'value')
    }
    assert.equal(personalOnlySettingRefusal({ key: PERSON_COLOUR_SETTING_KEY, scope: 'user', locked: false, value: 'teal' })?.reason, 'value')
    assert.equal(personalOnlySettingRefusal({ key: FORM_OF_ADDRESS_SETTING_KEY, scope: 'user', locked: false, value: 'a\nb' })?.reason, 'value')
  })
})
