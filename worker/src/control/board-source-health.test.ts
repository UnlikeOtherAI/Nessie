import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import { UoaRosterUnavailableError } from '@nessie/team-admin'
import { healthAlertRecipients } from './board-source-health.js'

const fixture = () => {
  const db = {
    boardSource: { findUnique: async () => ({ organizationId: 'org', projectId: 'project',
      project: { teamId: 'team' }, connection: { ownerUserId: 'connection-owner' } }) },
    projectMember: { findMany: async () => [{ userId: 'project-admin' }] },
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org' }) },
    team: { findFirst: async () => ({ externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' }) },
    organizationMember: { findMany: async () => { throw new Error('bound recipient read used local members') } },
    teamMember: { findMany: async () => { throw new Error('bound recipient read used local members') } },
    organizationPrincipal: { findMany: async () => [
      { userId: 'connection-owner', uoaSub: 'connection-owner-sub' },
      { userId: 'project-admin', uoaSub: 'project-admin-sub' },
      { userId: 'org-owner', uoaSub: 'org-owner-sub' },
      { userId: 'other-team', uoaSub: 'other-team-sub' },
    ] },
  } as unknown as PrismaClient
  return db
}

test('board-source health recipients are intersected with the current exact team', async () => {
  const result = await healthAlertRecipients(fixture(), 'source', {
    readOrganization: async (orgId) => {
      assert.equal(orgId, 'uoa-org')
      return { items: [
        { uoaSub: 'org-owner-sub', status: 'ACTIVE', orgRole: 'owner' },
        { uoaSub: 'other-team-sub', status: 'ACTIVE', orgRole: 'admin' },
      ], meta: { hasMore: false } }
    },
    readTeam: async (team) => {
      assert.deepEqual(team, { externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' })
      return { items: [
        { uoaSub: 'connection-owner-sub', status: 'ACTIVE' },
        { uoaSub: 'project-admin-sub', status: 'ACTIVE' },
        { uoaSub: 'org-owner-sub', status: 'ACTIVE' },
        { uoaSub: 'other-team-sub', status: 'DEACTIVATED' },
      ], meta: { hasMore: false } }
    },
  })
  assert.deepEqual(result, { organizationId: 'org', projectId: 'project',
    userIds: ['connection-owner', 'project-admin', 'org-owner'] })
})

test('board-source health does not write a partial audience when UOA is unavailable', async () => {
  await assert.rejects(healthAlertRecipients(fixture(), 'source', {
    readTeam: async () => { throw new UoaRosterUnavailableError('offline') },
  }), UoaRosterUnavailableError)
})
