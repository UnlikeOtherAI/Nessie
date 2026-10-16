import assert from 'node:assert/strict'
import test from 'node:test'

import {
  consumePreparedLiveTeamPeople,
  prepareLiveTeamPeopleWithNames,
  PreparedLiveTeamPeopleError,
} from '../src/prepared-live-team-people.js'
import type { LiveTeamPeoplePrisma } from '../src/live-team-people.js'

const localPrisma = () => {
  let boundTeam = false
  const db = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findMany: async () => [] },
    organizationPrincipal: { findMany: async () => [] },
    productAccountLink: { findUnique: async () => null },
    team: { findFirst: async () => ({ externalOrgId: boundTeam ? 'uoa-org' : null,
      externalTeamId: boundTeam ? 'uoa-team' : null,
      project: { organization: { externalOrgId: null } } }) },
    teamMember: { findMany: async (query: { where: { teamId: string }; select?: { userId?: boolean } }) =>
      query.select?.userId ? [{ userId: 'member' }] : [{
        role: 'member', user: { id: query.where.teamId === 'team' ? 'member' : 'other',
          displayName: 'Local Name', email: null, organizationMembers: [{ role: 'member' }] },
      }] },
    setBoundTeam: (value: boolean) => { boundTeam = value },
  } as unknown as LiveTeamPeoplePrisma & { organizationMember: unknown; setBoundTeam(value: boolean): void }
  return db
}

test('prepared exact-team roster is one-use, actor-bound and rechecks local membership after locks', async () => {
  const db = localPrisma()
  const receipt = await prepareLiveTeamPeopleWithNames(db, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  })
  const people = await consumePreparedLiveTeamPeople(db, receipt, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  })
  assert.deepEqual(people, [{ userId: 'member', displayName: 'Local Name', email: null,
    orgRole: 'member', teamRole: 'member' }])
  await assert.rejects(consumePreparedLiveTeamPeople(db, receipt, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  }), PreparedLiveTeamPeopleError)

  const otherReceipt = await prepareLiveTeamPeopleWithNames(db, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  })
  await assert.rejects(consumePreparedLiveTeamPeople(db, otherReceipt, {
    organizationId: 'org', teamId: 'other-team', userId: 'actor',
  }), error => error instanceof PreparedLiveTeamPeopleError && error.code === 'invalid')
})

test('prepared exact-team roster rejects a changed team binding on consumption', async () => {
  const db = localPrisma()
  const receipt = await prepareLiveTeamPeopleWithNames(db, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  })
  db.setBoundTeam(true)
  await assert.rejects(consumePreparedLiveTeamPeople(db, receipt, {
    organizationId: 'org', teamId: 'team', userId: 'actor',
  }), error => error instanceof PreparedLiveTeamPeopleError && error.code === 'binding_changed')
})
