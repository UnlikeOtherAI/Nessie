import assert from 'node:assert/strict'
import test from 'node:test'
import {
  TeamDirectoryRecordSchema,
  TeamRecordSchema,
} from '@nessie/schemas'
import {
  mapCreatedTeamApiRecord,
  mapTeamDirectoryApiRecords,
} from '../src/routes/team-record-mapper.js'

const TEAM_ID = '0b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d'
const MISSING_LABEL_TEAM_ID = '1b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d'
const PROJECT_ID = '2b6f1c2a-3d4e-4f50-8a61-72839a4b5c6d'
const CALL_PROVIDER_AVAILABILITY = {
  google_meet: false,
  jitsi: true,
  microsoft_teams: false,
}

test('team GET mapping decorates live UOA labels, preserves null, and adds deployment state', () => {
  const records = [
    {
      ...TeamDirectoryRecordSchema.parse({
        id: TEAM_ID,
        name: 'Verified live UOA name',
        projectId: PROJECT_ID,
        callProvider: 'jitsi',
        createdAt: '2026-10-16T12:00:00.000Z',
        externallyManaged: true,
        organizationWide: true,
      }),
      externalTeamId: 'uoa-private-team-reference',
      memberCount: 3,
    },
    {
      ...TeamDirectoryRecordSchema.parse({
        id: MISSING_LABEL_TEAM_ID,
        name: null,
        projectId: PROJECT_ID,
        callProvider: 'google_meet',
        createdAt: '2026-10-16T12:00:00.000Z',
        externallyManaged: true,
      }),
      memberCount: 0,
    },
  ]

  const [live, missing] = mapTeamDirectoryApiRecords(records, CALL_PROVIDER_AVAILABILITY)
  assert.equal(live?.name, 'Verified live UOA name')
  assert.equal(missing?.name, null)
  assert.equal(live?.externallyManaged, true)
  assert.equal(missing?.externallyManaged, true)
  assert.equal(live?.organizationWide, undefined, 'a local projection is not a UOA grant or display claim')
  assert.deepEqual(live?.callProviderAvailability, CALL_PROVIDER_AVAILABILITY)
  assert.equal('externalTeamId' in (live ?? {}), false)
})

test('local team creation maps to the same API record without UOA ownership', () => {
  const record = TeamRecordSchema.parse({
    id: TEAM_ID,
    name: 'Locally created team',
    projectId: PROJECT_ID,
    callProvider: 'jitsi',
    createdAt: '2026-10-16T12:00:00.000Z',
  })
  const response = mapCreatedTeamApiRecord(record, CALL_PROVIDER_AVAILABILITY)

  assert.equal(response.name, 'Locally created team')
  assert.equal(response.externallyManaged, false)
  assert.deepEqual(response.callProviderAvailability, CALL_PROVIDER_AVAILABILITY)
})
