import assert from 'node:assert/strict'
import test from 'node:test'
import { DirectMessageParticipantSchema, PersonalAssistantPresenceParticipantSchema } from '../team-records.js'

const userId = '10000000-0000-4000-8000-000000000001'
const agentId = '10000000-0000-4000-8000-000000000002'
const bindingId = '10000000-0000-4000-8000-000000000003'

test('DM participant display keeps a stable reference for canonical null and an unavailable image', () => {
  assert.deepEqual(DirectMessageParticipantSchema.parse({ userId, displayName: null, avatarAvailable: false }),
    { userId, displayName: null, avatarAvailable: false })
  assert.equal(DirectMessageParticipantSchema.parse({ userId, displayName: 'Přejmenovaný člověk',
    avatarAvailable: true }).displayName, 'Přejmenovaný člověk')
})

test('unresolved PA display retains the binding, singleton agent and principal independently of labels', () => {
  const presence = { id: bindingId, agentId, principalUserId: userId,
    displayName: null, mentionName: null, isPersonalAssistant: true }
  assert.deepEqual(PersonalAssistantPresenceParticipantSchema.parse(presence), presence)
  assert.equal(PersonalAssistantPresenceParticipantSchema.parse({ ...presence,
    displayName: 'Personal Assistant' }).principalUserId, userId)
})
