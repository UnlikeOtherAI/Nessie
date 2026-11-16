import assert from 'node:assert/strict'
import test from 'node:test'

import { shouldSuppressMessageForPreferences } from '../src/facades/notifications/message-banner-preferences.js'
import { parseMessageCreatedPayload } from '../src/facades/notifications/message-notification-frames.js'

// T8 (docs/plans/2026-11-16-unread-alerts-followups.md): Settings ›
// Notifications governs the open app's banner and desktop notification the
// way it governs the push.
const ME = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const SOMEONE = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const NOON = new Date('2026-06-07T12:00:00.000Z')

const decide = (preferences: unknown, mentionUserIds: string[] | undefined, now = NOON) =>
  shouldSuppressMessageForPreferences({ currentUserId: ME, mentionUserIds, now, preferences })

test('each combination of Channel messages and Mentions, with and without a mention of me', () => {
  const cases = [
    // [pushMessages, pushMentions, ordinary message silenced, mention of me silenced]
    [true, true, false, false],
    [false, true, true, false],
    [true, false, false, true],
    [false, false, true, true],
  ] as const
  for (const [pushMessages, pushMentions, ordinarySilenced, mentionSilenced] of cases) {
    const preferences = { pushMentions, pushMessages }
    const label = `messages=${pushMessages} mentions=${pushMentions}`
    assert.equal(decide(preferences, undefined), ordinarySilenced, `${label}, ordinary`)
    assert.equal(decide(preferences, [SOMEONE]), ordinarySilenced, `${label}, mentions someone else`)
    assert.equal(decide(preferences, [SOMEONE, ME]), mentionSilenced, `${label}, mentions me`)
  }
})

test('absent switches are on, so nothing is silenced by default', () => {
  assert.equal(decide({}, undefined), false)
  assert.equal(decide(undefined, [ME]), false)
})

test('quiet hours silence an ordinary message and a mention alike, in the saved time zone', () => {
  const preferences = { pushQuietHours: { start: '22:00', end: '07:00', timezone: 'Europe/Prague' } }
  // 23:30 in Prague (UTC+1 in January): inside the window.
  const night = new Date('2026-01-10T22:30:00.000Z')
  assert.equal(decide(preferences, undefined, night), true)
  assert.equal(decide(preferences, [ME], night), true)
  // 12:30 in Prague: outside.
  const day = new Date('2026-01-10T11:30:00.000Z')
  assert.equal(decide(preferences, undefined, day), false)
  assert.equal(decide(preferences, [ME], day), false)
})

test('notifications off and Focus silence every message here too', () => {
  for (const preferences of [{ pushEnabled: false }, { focusModeEnabled: true }]) {
    assert.equal(decide(preferences, undefined), true)
    assert.equal(decide(preferences, [ME]), true)
  }
})

test('without a signed-in person nothing reads as a mention', () => {
  assert.equal(shouldSuppressMessageForPreferences({
    currentUserId: '', mentionUserIds: [''], now: NOON, preferences: { pushMessages: false },
  }), true)
})

test('the frame parser reads who is mentioned and treats an older frame as naming nobody', () => {
  const base = { channelId: 'channel-1', contentPreview: 'hi', messageId: 'm-1', role: 'user', threadId: 't-1' }
  const mentioning = parseMessageCreatedPayload({ ...base, mentionUserIds: [ME, SOMEONE] })
  assert.deepEqual(mentioning?.mentionUserIds, [ME, SOMEONE])
  assert.deepEqual(parseMessageCreatedPayload(base)?.mentionUserIds, [])
  assert.deepEqual(parseMessageCreatedPayload({ ...base, mentionUserIds: 'nope' })?.mentionUserIds, [])
  assert.deepEqual(parseMessageCreatedPayload({ ...base, mentionUserIds: [ME, 7, null] })?.mentionUserIds, [ME])
})

test('an announcement is not silenced by Channel messages or Mentions, only by quiet hours, Focus and off', () => {
  const announce = (preferences: unknown, now = NOON) => shouldSuppressMessageForPreferences({
    currentUserId: ME, isAnnouncement: true, now, preferences,
  })
  assert.equal(announce({ pushMentions: false, pushMessages: false }), false)
  assert.equal(announce({ pushEnabled: false }), true)
  assert.equal(announce({ focusModeEnabled: true }), true)
  const quiet = { pushQuietHours: { start: '22:00', end: '07:00', timezone: 'Europe/Prague' } }
  assert.equal(announce(quiet, new Date('2026-01-10T22:30:00.000Z')), true)
})

test('the frame parser reads the announcement mark and treats an older frame as an ordinary message', () => {
  const base = { channelId: 'channel-1', contentPreview: 'hi', messageId: 'm-1', role: 'user', threadId: 't-1' }
  assert.equal(parseMessageCreatedPayload({ ...base, isAnnouncement: true })?.isAnnouncement, true)
  assert.equal(parseMessageCreatedPayload(base)?.isAnnouncement, false)
  assert.equal(parseMessageCreatedPayload({ ...base, isAnnouncement: 'yes' })?.isAnnouncement, false)
})
