import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { handleTriggerHealthAlert } from '../src/control/trigger-health-dispatch.js'

const ENCRYPTION_KEY_RING = {
  activeVersion: 'test-key',
  keys: { 'test-key': 'test-at-rest-encryption-root' },
} as const

const organizationId = '10000000-0000-4000-8000-000000000001'
const triggerId = '10000000-0000-4000-8000-000000000002'
const privateOwnerId = '10000000-0000-4000-8000-000000000003'
const orgOwnerId = '10000000-0000-4000-8000-000000000004'

test('a private agent health alert reaches its owner only while they retain the exact team', async () => {
  const alertRows: Array<{ userId: string }> = []
  let ownerListRead = false
  let checkedTeam = false
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    agentTrigger: {
      findUnique: async () => ({
        agent: {
          organizationId,
          ownerUserId: privateOwnerId,
          visibility: 'private' as const,
          teamId: 'owning-team',
        },
        config: { launchOrigin: { userId: privateOwnerId } },
        name: 'Private daily brief',
        targetChannel: null,
        workflowInstallation: null,
      }),
    },
    organizationMember: {
      findFirst: async ({ where }: { where: { userId: string } }) =>
        where.userId === privateOwnerId ? { userId: privateOwnerId } : null,
      findMany: async () => {
        ownerListRead = true
        return [{ userId: orgOwnerId }]
      },
    },
    userAlert: {
      createMany: async ({ data }: { data: Array<{ userId: string }> }) => {
        alertRows.push(...data)
        return { count: data.length }
      },
    },
    pushCredential: { findMany: async () => [] },
    mcpOAuthSecret: { findUnique: async () => null },
  } as unknown as PrismaClient

  await handleTriggerHealthAlert(
    { prisma, hasTeamEntitlement: async (_client, input) => {
      checkedTeam = input.teamId === 'owning-team' && input.userId === privateOwnerId
      return true
    } },
    {
      healthRevision: 1,
      reason: 'uoa_identity_unverifiable',
      status: 'needs_reauthorization',
      triggerId,
    },
  )

  assert.deepEqual(alertRows.map((row) => row.userId), [privateOwnerId])
  assert.equal(checkedTeam, true)
  assert.equal(ownerListRead, false, 'private alerts must not widen to organization owners')
})

test('a private trigger with no verifiable owning team fails closed', async () => {
  const alertRows: Array<{ userId: string }> = []
  let entitlementChecked = false
  const prisma = {
    agentTrigger: { findUnique: async () => ({
      agent: { organizationId, ownerUserId: privateOwnerId, visibility: 'private' as const, teamId: null },
      config: { launchOrigin: { userId: privateOwnerId } },
      name: 'Unscoped private schedule',
      scopeProject: null,
      targetChannel: null,
      workflowInstallation: null,
    }) },
    userAlert: { createMany: async ({ data }: { data: Array<{ userId: string }> }) => {
      alertRows.push(...data)
      return { count: data.length }
    } },
    pushCredential: { findMany: async () => [] },
    mcpOAuthSecret: { findUnique: async () => null },
  } as unknown as PrismaClient

  await handleTriggerHealthAlert({
    prisma,
    hasTeamEntitlement: async () => { entitlementChecked = true; return true },
  }, {
    healthRevision: 1,
    reason: 'uoa_identity_unverifiable',
    status: 'needs_reauthorization',
    triggerId,
  })

  assert.equal(entitlementChecked, false)
  assert.deepEqual(alertRows, [])
})

test('a private team agent owner must still hold the exact team entitlement', async () => {
  const alertRows: Array<{ userId: string }> = []
  let checked: { organizationId: string; teamId: string; userId: string } | null = null
  const prisma = {
    agentTrigger: {
      findUnique: async () => ({
        agent: { organizationId, ownerUserId: privateOwnerId, visibility: 'private' as const, teamId: 'owning-team' },
        config: { launchOrigin: { userId: privateOwnerId } },
        name: 'Private team schedule',
        scopeProject: null,
        targetChannel: null,
        workflowInstallation: null,
      }),
    },
    userAlert: {
      createMany: async ({ data }: { data: Array<{ userId: string }> }) => {
        alertRows.push(...data)
        return { count: data.length }
      },
    },
    pushCredential: { findMany: async () => [] },
    mcpOAuthSecret: { findUnique: async () => null },
  } as unknown as PrismaClient

  await handleTriggerHealthAlert({
    prisma,
    hasTeamEntitlement: async (_client, input) => {
      checked = { organizationId: input.organizationId, teamId: input.teamId, userId: input.userId }
      return false
    },
  }, {
    healthRevision: 1,
    reason: 'uoa_identity_unverifiable',
    status: 'needs_reauthorization',
    triggerId,
  })

  assert.deepEqual(checked, { organizationId, teamId: 'owning-team', userId: privateOwnerId })
  assert.deepEqual(alertRows, [], 'organization membership alone cannot receive a team-owned private alert')
})

test('bound team-agent health alerts use the live UOA admin roster', async () => {
  const alertRows: Array<{ userId: string }> = []
  let localAdminRead = false
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    team: { findFirst: async () => ({ externalOrgId: 'uoa-org-1', externalTeamId: 'uoa-team-1' }) },
    organizationPrincipal: { findMany: async () => [{ userId: orgOwnerId, uoaSub: 'uoa-admin' }] },
    agentTrigger: {
      findUnique: async () => ({
        agent: { organizationId, ownerUserId: privateOwnerId, visibility: 'team' as const, teamId: 'team-1' },
        config: { launchOrigin: { userId: privateOwnerId } },
        name: 'Team schedule',
        scopeProject: null,
        targetChannel: null,
        workflowInstallation: null,
      }),
    },
    organizationMember: {
      findMany: async () => { localAdminRead = true; return [{ userId: privateOwnerId }] },
    },
    userAlert: {
      createMany: async ({ data }: { data: Array<{ userId: string }> }) => {
        alertRows.push(...data)
        return { count: data.length }
      },
    },
    pushCredential: { findMany: async () => [] },
    mcpOAuthSecret: { findUnique: async () => null },
  } as unknown as PrismaClient

  await handleTriggerHealthAlert({
    prisma,
    notificationRoster: {
      uoaConfigured: true,
      readOrganization: async () => ({
        items: [{ uoaSub: 'uoa-admin', orgRole: 'admin', status: 'ACTIVE' }],
        meta: { hasMore: false },
      }),
      readTeam: async (team) => {
        assert.equal(team.externalTeamId, 'uoa-team-1')
        return {
          items: [{ uoaSub: 'uoa-admin', teamRole: 'admin', status: 'ACTIVE' }],
          meta: { hasMore: false },
        }
      },
    },
  }, {
    healthRevision: 1,
    reason: 'uoa_identity_unverifiable',
    status: 'needs_reauthorization',
    triggerId,
  })

  assert.equal(localAdminRead, false)
  assert.deepEqual(alertRows.map((row) => row.userId), [orgOwnerId])
})

test('a bound trigger alert roster outage propagates without querying local administrators', async () => {
  let localAdminRead = false
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    team: { findFirst: async () => ({ externalOrgId: 'uoa-org-1', externalTeamId: 'uoa-team-1' }) },
    organizationPrincipal: { findMany: async () => [] },
    agentTrigger: {
      findUnique: async () => ({
        agent: { organizationId, ownerUserId: privateOwnerId, visibility: 'team' as const, teamId: 'team-1' },
        config: { launchOrigin: { userId: privateOwnerId } },
        name: 'Team schedule',
        scopeProject: null,
        targetChannel: null,
        workflowInstallation: null,
      }),
    },
    organizationMember: {
      findMany: async () => { localAdminRead = true; return [{ userId: privateOwnerId }] },
    },
    userAlert: { createMany: async () => ({ count: 0 }) },
    pushCredential: { findMany: async () => [] },
    mcpOAuthSecret: { findUnique: async () => null },
  } as unknown as PrismaClient

  await assert.rejects(() => handleTriggerHealthAlert({
    prisma,
    notificationRoster: {
      uoaConfigured: true,
      readOrganization: async () => { throw new Error('UOA unavailable') },
      readTeam: async () => ({ items: [], meta: { hasMore: false } }),
    },
  }, {
    healthRevision: 1,
    reason: 'uoa_identity_unverifiable',
    status: 'needs_reauthorization',
    triggerId,
  }), /UOA unavailable/)
  assert.equal(localAdminRead, false)
})
