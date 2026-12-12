import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  DISMISSED_NOTICES_MAX, DISMISSED_NOTICES_SETTING_KEY, DismissedNoticesSchema, MEMBER_GUIDANCE_NOTICE,
  parseDismissedNotices, withDismissedNotice,
} from '../person-notices.js'
import { isPersonalOnlySettingKey, personalOnlySettingRefusal } from '../personal-only-settings.js'

describe('the notices a person dismissed', () => {
  it('is a personal-only setting of its own', () => {
    assert.equal(DISMISSED_NOTICES_SETTING_KEY, 'person.dismissedNotices')
    assert.equal(isPersonalOnlySettingKey(DISMISSED_NOTICES_SETTING_KEY), true)
    const write = (scope: 'organization' | 'team' | 'user', value: unknown, locked = false) =>
      personalOnlySettingRefusal({ key: DISMISSED_NOTICES_SETTING_KEY, locked, scope, value })?.reason ?? null
    assert.equal(write('user', { notices: [MEMBER_GUIDANCE_NOTICE] }), null)
    assert.equal(write('user', null), null)
    assert.equal(write('team', { notices: [] }), 'scope')
    assert.equal(write('organization', { notices: [] }), 'scope')
    assert.equal(write('user', { notices: [] }, true), 'scope')
    assert.equal(write('user', { notices: ['Rules'] }), 'value')
  })

  it('keeps short lower-case names and nothing else', () => {
    assert.deepEqual(parseDismissedNotices({ notices: ['member-guidance'] }), { notices: ['member-guidance'] })
    for (const value of [
      { notices: ['Member'] }, { notices: ['1st'] }, { notices: [`a${'b'.repeat(32)}`] }, { notices: [], note: 'x' },
      { notices: Array.from({ length: DISMISSED_NOTICES_MAX + 1 }, (_, index) => `n${index}`) }, ['member-guidance'],
    ]) {
      assert.equal(DismissedNoticesSchema.safeParse(value).success, false, JSON.stringify(value))
    }
  })

  it('reads nothing dismissed for no row or one that does not parse, and each name once', () => {
    for (const stored of [null, undefined, 3, { notices: ['Nope'] }]) assert.deepEqual(parseDismissedNotices(stored), { notices: [] })
    assert.deepEqual(parseDismissedNotices({ notices: ['a', 'a'] }), { notices: ['a'] })
  })

  it('adds a notice once, and lets the oldest go when the row is full', () => {
    const once = withDismissedNotice({ notices: [] }, MEMBER_GUIDANCE_NOTICE)
    assert.deepEqual(once, { notices: [MEMBER_GUIDANCE_NOTICE] })
    assert.equal(withDismissedNotice(once, MEMBER_GUIDANCE_NOTICE), once)
    const full = { notices: Array.from({ length: DISMISSED_NOTICES_MAX }, (_, index) => `n${index}`) }
    const next = withDismissedNotice(full, 'latest')
    assert.equal(next.notices.length, DISMISSED_NOTICES_MAX)
    assert.equal(next.notices.at(-1), 'latest')
    assert.equal(next.notices.includes('n0'), false)
  })
})
