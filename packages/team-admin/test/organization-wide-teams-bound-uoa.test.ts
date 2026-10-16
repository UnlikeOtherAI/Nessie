import assert from 'node:assert/strict'
import test from 'node:test'

import type { Prisma } from '@prisma/client'
import { projectOrganizationIntoTeam, projectOrganizationWideMemberships } from '../src/organization-wide-teams.js'

test('bound organizations never project organization membership into local team or project rows', async () => {
  let membershipReads = 0
  let teamReads = 0
  let writes = 0
  const tx = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    organizationMember: {
      findUnique: async () => { membershipReads += 1; return { deactivatedAt: null, role: 'owner' } },
      findMany: async () => { membershipReads += 1; return [{ role: 'owner', userId: 'user-1' }] },
    },
    team: {
      findMany: async () => { teamReads += 1; return [{ id: 'local-team', projectId: 'local-project' }] },
      findFirst: async () => { teamReads += 1; return { id: 'local-team', projectId: 'local-project' } },
    },
    teamMember: {
      createMany: async () => { writes += 1; return { count: 1 } },
      updateMany: async () => { writes += 1; return { count: 1 } },
    },
    projectMember: { createMany: async () => { writes += 1; return { count: 1 } } },
  } as unknown as Prisma.TransactionClient

  assert.deepEqual(await projectOrganizationWideMemberships(tx, {
    organizationId: 'local-org', teamId: 'local-team', userId: 'user-1',
  }), [])
  await projectOrganizationIntoTeam(tx, { organizationId: 'local-org', teamId: 'local-team' })
  assert.equal(membershipReads, 0)
  assert.equal(teamReads, 0)
  assert.equal(writes, 0)
})

test('local organization-wide projection only selects teams with both UOA bindings absent', async () => {
  let teamWhere: Record<string, unknown> | undefined
  const tx = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findUnique: async () => ({ deactivatedAt: null, role: 'member' }) },
    team: { findMany: async (query: { where: Record<string, unknown> }) => {
      teamWhere = query.where
      return []
    } },
  } as unknown as Prisma.TransactionClient

  assert.deepEqual(await projectOrganizationWideMemberships(tx, {
    organizationId: 'local-org', userId: 'user-1',
  }), [])
  assert.deepEqual(teamWhere, {
    systemManaged: false,
    OR: [
      { project: { organizationId: 'local-org' } },
      { projects: { some: { organizationId: 'local-org' } } },
    ],
    organizationWide: true,
    externalOrgId: null,
    externalTeamId: null,
  })
})
