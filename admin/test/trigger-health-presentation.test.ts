import assert from 'node:assert/strict'
import test from 'node:test'

import {
  formatTriggerDeliveryPayload,
  getTriggerHealthMessage,
  getTriggerTone,
} from '../src/components/features/triggers/trigger-presentation.js'

// What a person reads when a schedule has stopped.
//
// The Triggers page could previously show that a trigger was in ERROR but never
// why: the cause lived only in the newest delivery row's `errorMessage`, which
// is how one production sweep stayed broken and unexplained for nineteen days.
// The reason is now a stable server code, and these are the sentences it turns
// into — plus the fallbacks, because an unknown code must still say something
// true rather than render blank.

test('a stopped schedule explains itself from its reason code', () => {
  const message = getTriggerHealthMessage({
    healthReason: 'uoa_identity_unverifiable',
    healthDetail: undefined,
  })
  assert.match(String(message), /can no longer confirm the sign-in it was created with/)
  assert.match(String(message), /Reauthorize/)
  // The sign-in provider is infrastructure; the sentence names what to do, not whose.
  assert.doesNotMatch(String(message), /UnlikeOtherAI|UOA/)
})

test('each reason names its own remedy rather than one generic failure', () => {
  const channel = getTriggerHealthMessage({
    healthReason: 'channel_access_lost',
    healthDetail: undefined,
  })
  const member = getTriggerHealthMessage({
    healthReason: 'member_inactive',
    healthDetail: undefined,
  })
  const agent = getTriggerHealthMessage({
    healthReason: 'agent_channel_access_lost',
    healthDetail: undefined,
  })
  assert.match(String(channel), /target channel/)
  assert.match(String(channel), /Add them back, then resume/)
  assert.match(String(agent), /agent is no longer in its target channel/)
  assert.match(String(agent), /Add the agent back, then resume/)
  assert.match(String(member), /no longer an active member/)
  assert.notEqual(channel, member)
  assert.notEqual(channel, agent)
})

test('an unrecognized reason falls back to the detail, then to a plain sentence', () => {
  assert.equal(
    getTriggerHealthMessage({
      healthReason: 'something_new_the_server_added',
      healthDetail: 'Scheduled task cannot run because of a newer check.',
    }),
    'Scheduled task cannot run because of a newer check.',
  )
  assert.equal(
    getTriggerHealthMessage({
      healthReason: 'something_new_the_server_added',
      healthDetail: undefined,
    }),
    'This schedule has stopped running.',
  )
})

test('a healthy schedule shows no failure banner', () => {
  assert.equal(
    getTriggerHealthMessage({ healthReason: undefined, healthDetail: undefined }),
    null,
  )
})

test('needs_reauthorization reads as recoverable, not as a hard error', () => {
  // Tone drives the status pill. Reauthorizing is a button away, so it is not
  // painted with the same finality as a broken target.
  assert.equal(getTriggerTone('needs_reauthorization'), 'warning')
  assert.equal(getTriggerTone('error'), 'danger')
  assert.equal(getTriggerTone('active'), 'success')
})

test('a delivery payload remains inspectable as formatted JSON', () => {
  assert.equal(
    formatTriggerDeliveryPayload({ nested: { count: 2 }, source: 'external' }),
    '{\n  "nested": {\n    "count": 2\n  },\n  "source": "external"\n}',
  )
  assert.equal(formatTriggerDeliveryPayload(null), 'null')
})
