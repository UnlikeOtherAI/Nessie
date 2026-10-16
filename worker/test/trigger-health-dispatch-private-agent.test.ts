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

test('a private agent health alert reaches its active owner alone', async () => {
  const alertRows: Array<{ userId: string }> = []
  let ownerListRead = false
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    agentTrigger: {
      findUnique: async () => ({
        agent: {
          organizationId,
          ownerUserId: privateOwnerId,
          visibility: 'private' as const,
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
    { prisma },
    {
      healthRevision: 1,
      reason: 'uoa_identity_unverifiable',
      status: 'needs_reauthorization',
      triggerId,
    },
  )

  assert.deepEqual(alertRows.map((row) => row.userId), [privateOwnerId])
  assert.equal(ownerListRead, false, 'private alerts must not widen to organization owners')
})

test('bound team-agent health alerts use the live UOA admin roster', async () => {
  const alertRows: Array<{ userId: string }> = []
  let localAdminRead = false
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    organizationPrincipal: { findMany: async () => [{ userId: orgOwnerId, uoaSub: 'uoa-admin' }] },
    agentTrigger: {
      findUnique: async () => ({
        agent: { organizationId, ownerUserId: privateOwnerId, visibility: 'team' as const },
        config: { launchOrigin: { userId: privateOwnerId } },
        name: 'Team schedule',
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
    organizationPrincipal: { findMany: async () => [] },
    agentTrigger: {
      findUnique: async () => ({
        agent: { organizationId, ownerUserId: privateOwnerId, visibility: 'team' as const },
        config: { launchOrigin: { userId: privateOwnerId } },
        name: 'Team schedule',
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
    },
  }, {
    healthRevision: 1,
    reason: 'uoa_identity_unverifiable',
    status: 'needs_reauthorization',
    triggerId,
  }), /UOA unavailable/)
  assert.equal(localAdminRead, false)
})
