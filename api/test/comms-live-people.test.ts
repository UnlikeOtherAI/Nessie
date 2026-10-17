import assert from 'node:assert/strict'
import test from 'node:test'

import { UoaRosterUnavailableError, type LiveTeamPersonWithName } from '@nessie/team-admin'

import { loadCommsTeamPeople } from '../src/services/comms/live-people.js'
import { loadContactLinkerNames } from '../src/services/comms/contacts/read.js'
import { actor, withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('Clients human labels use the current exact-team roster and propagate outages', async () => {
  await withFixture(async (fixture) => {
    const identity = {
      organizationId: 'uoa-org-current', subject: 'subject-current', teamId: 'uoa-team-current', tokenVersion: 8,
    }
    const currentActor = {
      ...actor(fixture.organizationId, fixture.memberId, fixture.teamId),
      actionContext: { requestId: 'clients-live-labels', uoaIdentity: identity },
    }
    const calls: string[] = []
    const person: LiveTeamPersonWithName = {
      userId: fixture.outsiderId, displayName: 'Current UOA name', email: null,
      avatarImageUrl: null, orgRole: null, teamRole: null,
    }
    const people = await loadCommsTeamPeople(fixture.prisma, currentActor,
      [fixture.teamId, 'another-team', fixture.teamId], async (_prisma, input) => {
        calls.push(`${input.teamId}:${input.userId}:${input.uoaIdentity?.subject}`)
        return input.teamId === fixture.teamId ? [person] : []
      })

    assert.deepEqual(calls, [
      `${fixture.teamId}:${fixture.memberId}:subject-current`,
      `another-team:${fixture.memberId}:subject-current`,
    ])
    assert.equal(people.get(fixture.teamId)?.get(fixture.outsiderId)?.displayName, 'Current UOA name')
    assert.equal(people.get('another-team')?.has(fixture.outsiderId), false,
      'one team cannot lend its live label to another team')

    const linkerNames = await loadContactLinkerNames({ prisma: fixture.prisma,
      readTeamPeople: async (_prisma, input) => {
        assert.deepEqual(input, {
          organizationId: fixture.organizationId, teamId: fixture.teamId,
          userId: fixture.memberId, uoaIdentity: identity,
        })
        return [person]
      } }, currentActor, fixture.teamId)
    assert.equal(linkerNames.get(fixture.outsiderId), 'Current UOA name')

    await assert.rejects(
      loadContactLinkerNames({ prisma: fixture.prisma, readTeamPeople: async () => {
        throw new UoaRosterUnavailableError('The current roster is unavailable')
      } }, currentActor, fixture.teamId),
      UoaRosterUnavailableError,
    )
  })
})
