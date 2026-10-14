import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { listLiveTeamPeople } from '../src/live-team-people.js'

test('local recipients are selected-team active members, with the owning team resolved explicitly', async () => {
  const prisma = {
    team: { findFirst: async (query: { where: unknown }) => {
      assert.deepEqual(query.where, { id: 'team-a', project: { organizationId: 'org' } })
      return { externalTeamId: null, organizationWide: false, project: { organization: { externalOrgId: null } } }
    } },
    teamMember: { findMany: async (query: { where: unknown }) => {
      assert.deepEqual(query.where, { teamId: 'team-a', user: { organizationMembers: {
        some: { organizationId: 'org', deactivatedAt: null },
      } } })
      return [{ role: 'member', user: { id: 'person-a', displayName: 'Person A' } }]
    } },
  } as unknown as PrismaClient
  assert.deepEqual(await listLiveTeamPeople(prisma, { organizationId: 'org', teamId: 'team-a' }),
    [{ userId: 'person-a', displayName: 'Person A', role: 'member' }])
})

test('a hidden system team in a bound organisation never falls back to local membership', async () => {
  const prisma = {
    team: { findFirst: async () => ({ externalTeamId: null, organizationWide: false,
      project: { organization: { externalOrgId: 'org_uoa' } } }) },
    teamMember: { findMany: async () => { assert.fail('local membership is not a bound roster') } },
  } as unknown as PrismaClient
  await assert.rejects(listLiveTeamPeople(prisma, { organizationId: 'org', teamId: 'hidden-system' }),
    /no UnlikeOtherAI roster binding/)
})
