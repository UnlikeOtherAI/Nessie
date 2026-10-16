import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { CallRecordSchema } from '@nessie/schemas'
import { hydrateCallRecordPeople } from '../src/services/calls.js'

const id = () => randomUUID()

test('call profile fields come only from the current selected-team roster', () => {
  const callerId = id()
  const participantId = id()
  const removedInviteeId = id()
  const call = CallRecordSchema.parse({
    id: id(),
    channelId: id(),
    channelName: 'Support',
    roomId: null,
    provider: 'jitsi',
    meetingUri: 'https://meet.example.test/room',
    status: 'active',
    startedById: callerId,
    startedByDisplayName: null,
    startedAt: new Date().toISOString(),
    ringExpiresAt: null,
    endedAt: null,
    revision: 1,
    participants: [
      { userId: participantId, displayName: null, joinedAt: new Date().toISOString(), leftAt: null },
    ],
    invites: [
      { userId: removedInviteeId, displayName: null, state: 'declined', respondedAt: null },
    ],
  })

  const hydrated = hydrateCallRecordPeople(call, [
    { userId: callerId, displayName: 'Live caller' },
    { userId: participantId, displayName: null },
  ])

  assert.equal(hydrated.startedByDisplayName, 'Live caller')
  assert.equal(hydrated.participants[0]?.displayName, null)
  assert.equal(hydrated.invites[0]?.displayName, null)
  assert.equal(CallRecordSchema.parse(hydrated).startedByDisplayName, 'Live caller')
})

test('a call projection with no live roster keeps every human name nullable', () => {
  const callerId = id()
  const call = CallRecordSchema.parse({
    id: id(),
    channelId: id(),
    channelName: 'Support',
    roomId: null,
    provider: 'jitsi',
    meetingUri: null,
    status: 'ended',
    startedById: callerId,
    startedByDisplayName: null,
    startedAt: new Date().toISOString(),
    ringExpiresAt: null,
    endedAt: new Date().toISOString(),
    revision: 2,
    participants: [],
    invites: [],
  })

  assert.equal(hydrateCallRecordPeople(call, []).startedByDisplayName, null)
})
