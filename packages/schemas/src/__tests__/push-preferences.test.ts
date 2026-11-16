import assert from 'node:assert/strict'
import test from 'node:test'

import {
  isWithinPushQuietHours,
  shouldSuppressPushForPreferences,
} from '../push-preferences.js'

test('quiet hours include a same-day window start and exclude its end', () => {
  const quietHours = { start: '09:00', end: '10:00', timezone: 'UTC' }

  assert.equal(isWithinPushQuietHours(quietHours, new Date('2026-06-07T09:00:00.000Z')), true)
  assert.equal(isWithinPushQuietHours(quietHours, new Date('2026-06-07T10:00:00.000Z')), false)
})

test('quiet hours handle windows that cross midnight', () => {
  const quietHours = { start: '22:00', end: '06:00', timezone: 'UTC' }

  assert.equal(isWithinPushQuietHours(quietHours, new Date('2026-06-07T23:30:00.000Z')), true)
  assert.equal(isWithinPushQuietHours(quietHours, new Date('2026-06-08T05:30:00.000Z')), true)
  assert.equal(isWithinPushQuietHours(quietHours, new Date('2026-06-08T12:00:00.000Z')), false)
})

test('quiet hours evaluate now in the user timezone', () => {
  const quietHours = { start: '09:00', end: '10:00', timezone: 'America/New_York' }

  assert.equal(isWithinPushQuietHours(quietHours, new Date('2026-06-07T13:30:00.000Z')), true)
})

test('per-event preferences are enabled by default and suppress only their own event', () => {
  const now = new Date('2026-06-07T12:00:00.000Z')
  const pushKinds = [
    'messages',
    'mentions',
    'announcements',
    'budgetAlerts',
    'assignedWork',
    'incomingCalls',
    'publishedKnowledge',
    'triggerHealth',
  ] as const

  assert.equal(shouldSuppressPushForPreferences({}, now, 'messages'), false)
  for (const kind of pushKinds) {
    assert.equal(shouldSuppressPushForPreferences({ focusModeEnabled: true }, now, kind), true)
  }
  assert.equal(shouldSuppressPushForPreferences({}, now, 'mentions'), false)
  assert.equal(shouldSuppressPushForPreferences({}, now, 'budgetAlerts'), false)
  assert.equal(shouldSuppressPushForPreferences({}, now, 'assignedWork'), false)
  assert.equal(shouldSuppressPushForPreferences({}, now, 'publishedKnowledge'), false)
  assert.equal(shouldSuppressPushForPreferences({ pushIncomingCalls: false }, now, 'incomingCalls'), true)
  assert.equal(shouldSuppressPushForPreferences({ pushMessages: false }, now, 'messages'), true)
  assert.equal(shouldSuppressPushForPreferences({ pushMessages: false }, now, 'mentions'), false)
  assert.equal(shouldSuppressPushForPreferences({ pushMentions: false }, now, 'mentions'), true)
  assert.equal(shouldSuppressPushForPreferences({ pushMessages: false, pushMentions: false },
    now, 'announcements'), false)
  assert.equal(shouldSuppressPushForPreferences({ pushBudgetAlerts: false }, now, 'budgetAlerts'), true)
  assert.equal(shouldSuppressPushForPreferences({ pushAssignedWork: false }, now, 'assignedWork'), true)
  assert.equal(
    shouldSuppressPushForPreferences({ pushPublishedKnowledge: false }, now, 'publishedKnowledge'),
    true,
  )
})

test('Clients attention pushes have their own switch, on when absent', () => {
  const now = new Date('2026-06-07T12:00:00.000Z')
  assert.equal(shouldSuppressPushForPreferences({}, now, 'clientsAttention'), false)
  assert.equal(
    shouldSuppressPushForPreferences({ pushClientsAttention: false }, now, 'clientsAttention'),
    true,
  )
  // No other switch silences it, and it silences nothing else.
  assert.equal(shouldSuppressPushForPreferences({
    pushAssignedWork: false,
    pushBudgetAlerts: false,
    pushMentions: false,
    pushMessages: false,
    pushTriggerHealth: false,
  }, now, 'clientsAttention'), false)
  assert.equal(
    shouldSuppressPushForPreferences({ pushClientsAttention: false }, now, 'triggerHealth'),
    false,
  )
  // The global switches still win.
  assert.equal(shouldSuppressPushForPreferences({ pushEnabled: false }, now, 'clientsAttention'), true)
  assert.equal(
    shouldSuppressPushForPreferences({ focusModeEnabled: true }, now, 'clientsAttention'),
    true,
  )
})

// The rule moved here from the worker so the open admin applies the same one
// (docs/plans/2026-11-16-unread-alerts-followups.md, T8).
test('quiet hours across midnight in a named time zone use that zone, not UTC', () => {
  // 22:00–07:00 in Prague (UTC+1 in January).
  const preferences = { pushQuietHours: { start: '22:00', end: '07:00', timezone: 'Europe/Prague' } }

  // 23:30 Prague = 22:30 UTC: inside.
  assert.equal(shouldSuppressPushForPreferences(preferences, new Date('2026-01-10T22:30:00.000Z'), 'messages'), true)
  // 06:30 Prague = 05:30 UTC: still inside, on the next day.
  assert.equal(shouldSuppressPushForPreferences(preferences, new Date('2026-01-11T05:30:00.000Z'), 'mentions'), true)
  // 07:30 Prague = 06:30 UTC: outside, though 06:30 would be inside in UTC.
  assert.equal(shouldSuppressPushForPreferences(preferences, new Date('2026-01-11T06:30:00.000Z'), 'messages'), false)
  // 21:30 UTC = 22:30 Prague: inside, though 21:30 is outside in UTC.
  assert.equal(shouldSuppressPushForPreferences(preferences, new Date('2026-01-10T21:30:00.000Z'), 'messages'), true)
})

test('quiet hours silence every kind, announcements included', () => {
  const preferences = { pushQuietHours: { start: '00:00', end: '23:59', timezone: 'UTC' } }
  const now = new Date('2026-06-07T12:00:00.000Z')
  for (const kind of ['messages', 'mentions', 'announcements', 'incomingCalls'] as const) {
    assert.equal(shouldSuppressPushForPreferences(preferences, now, kind), true)
  }
})

test('the message and mention switches are independent of each other', () => {
  const now = new Date('2026-06-07T12:00:00.000Z')
  const cases = [
    { pushMessages: true, pushMentions: true, messages: false, mentions: false },
    { pushMessages: false, pushMentions: true, messages: true, mentions: false },
    { pushMessages: true, pushMentions: false, messages: false, mentions: true },
    { pushMessages: false, pushMentions: false, messages: true, mentions: true },
  ]
  for (const { messages, mentions, ...preferences } of cases) {
    assert.equal(shouldSuppressPushForPreferences(preferences, now, 'messages'), messages)
    assert.equal(shouldSuppressPushForPreferences(preferences, now, 'mentions'), mentions)
  }
})

test('turning notifications off or Focus silences messages and mentions alike', () => {
  const now = new Date('2026-06-07T12:00:00.000Z')
  for (const preferences of [{ pushEnabled: false }, { focusModeEnabled: true }]) {
    assert.equal(shouldSuppressPushForPreferences(preferences, now, 'messages'), true)
    assert.equal(shouldSuppressPushForPreferences(preferences, now, 'mentions'), true)
  }
  assert.equal(shouldSuppressPushForPreferences({ pushEnabled: true, focusModeEnabled: false }, now, 'messages'), false)
})

test('absent or malformed preferences never silence anything', () => {
  const now = new Date('2026-06-07T12:00:00.000Z')
  for (const preferences of [undefined, null, {}, { pushMessages: 'no' }, 'nonsense', 42]) {
    assert.equal(shouldSuppressPushForPreferences(preferences, now, 'messages'), false)
    assert.equal(shouldSuppressPushForPreferences(preferences, now, 'mentions'), false)
  }
  // A quiet-hours window with an unknown zone fails the schema, so it is malformed too.
  assert.equal(shouldSuppressPushForPreferences({
    pushQuietHours: { start: '00:00', end: '23:59', timezone: 'Mars/Olympus' },
  }, now, 'messages'), false)
})
