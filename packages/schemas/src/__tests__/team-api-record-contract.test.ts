import assert from 'node:assert/strict'
import test from 'node:test'

import {
  TeamDirectoryRecordSchema,
  type TeamDirectoryRecord,
} from '../team-directory.js'

const UUID = '0b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d'

test('team API contract retains directory ownership and deployment provider state', () => {
  const record: TeamDirectoryRecord = TeamDirectoryRecordSchema.parse({
    id: UUID,
    name: null,
    projectId: UUID,
    callProvider: 'jitsi',
    createdAt: '2026-10-16T12:00:00.000Z',
    externallyManaged: true,
    memberCount: null,
    callProviderAvailability: {
      google_meet: false,
      jitsi: true,
      microsoft_teams: false,
    },
  })

  assert.equal(record.name, null, 'a missing live UOA label remains honestly unavailable')
  assert.equal(record.externallyManaged, true)
  assert.deepEqual(record.callProviderAvailability, {
    google_meet: false,
    jitsi: true,
    microsoft_teams: false,
  })
  assert.equal(TeamDirectoryRecordSchema.safeParse({
    ...record,
    externallyManaged: undefined,
  }).success, false, 'directory ownership must not disappear during cache parsing')
  assert.equal(TeamDirectoryRecordSchema.safeParse({
    ...record,
    callProviderAvailability: undefined,
  }).success, false, 'provider configuration is part of every API team record')
})
