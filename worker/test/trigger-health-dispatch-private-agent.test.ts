import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'

import { handleTriggerHealthAlert } from '../src/control/trigger-health-dispatch.js'
import { readPushSource } from '../src/control/push-source-authority.js'

const ENCRYPTION_KEY_RING = {
  activeVersion: 'test-key',
  keys: { 'test-key': 'test-at-rest-encryption-root' },
} as const

const organizationId = '10000000-0000-4000-8000-000000000001'
const triggerId = '10000000-0000-4000-8000-000000000002'
const privateOwnerId = '10000000-0000-4000-8000-000000000003'
const orgOwnerId = '10000000-0000-4000-8000-000000000004'

for (const visibility of ['private', 'team'] as const) {
  test(`a private trigger on a ${visibility} agent alerts its owner alone`, async () => {
    const alertRows: Array<{ userId: string }> = []
    let ownerListRead = false
    const prisma = {
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      agentTrigger: {
        findUnique: async () => ({
          agentId: triggerId,
          agent: {
            organizationId,
            ownerUserId: privateOwnerId,
            visibility,
            teamId: triggerId,
          },
          config: { createdByUserId: privateOwnerId, visibilityRevision: 'current' },
          healthRevision: 1,
          name: 'Private daily brief',
          status: 'needs_reauthorization',
          targetChannel: null,
          type: 'scheduled',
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
      { prisma, encryptionKeyRing: ENCRYPTION_KEY_RING },
      {
        healthRevision: 1,
        reason: 'uoa_identity_unverifiable',
        status: 'needs_reauthorization',
        triggerId,
        visibilityRevision: 'current',
      },
    )

    assert.deepEqual(alertRows.map((row) => row.userId), [privateOwnerId])
    assert.equal(ownerListRead, false, 'private alerts must not widen to organization owners')

    const target = { kind: 'trigger', triggerId, healthRevision: 1, visibilityRevision: 'current' } as const
    assert.equal((await readPushSource(prisma, organizationId, orgOwnerId, target))?.allowed, false)
    assert.deepEqual(await readPushSource(prisma, organizationId, privateOwnerId, target), {
      teamId: triggerId, allowed: true, requiresAdmin: false,
    })

    await handleTriggerHealthAlert({ prisma, encryptionKeyRing: ENCRYPTION_KEY_RING }, {
      healthRevision: 1, reason: 'uoa_identity_unverifiable', status: 'needs_reauthorization',
      triggerId, visibilityRevision: 'previous',
    })
    assert.equal(alertRows.length, 1, 'a queued alert from a prior audience cannot notify the new audience')
  })
}
