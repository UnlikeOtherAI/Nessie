import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { UoaEntitlementAuthorizationError, resolveLiveEntitlementDecision } from '@nessie/runtime'
import { liveApproverOrNull } from './approver.js'

const ids = { organizationId: 'org', teamId: 'team', userId: 'person' }

test('approver admission requires current UOA membership in the owning team', async () => {
  let inputSeen: unknown
  const resolve: typeof resolveLiveEntitlementDecision = async (_prisma, input) => {
    inputSeen = input
    return { status: 'allowed' as const, entitlements: {
      kind: 'uoa' as const,
      organizationId: ids.organizationId,
      organizationRole: 'member',
      teamIds: ['other-team'],
      teamRoles: {},
      userId: ids.userId,
    } }
  }

  const result = await liveApproverOrNull({} as PrismaClient, ids, {}, resolve)
  assert.equal(result, null)
  assert.deepEqual(inputSeen, {
    allowStoredIdentity: true,
    organizationId: ids.organizationId,
    userId: ids.userId,
  })
})

test('approver admission keeps UOA outages retryable instead of returning no approver', async () => {
  const resolve = async () => ({ status: 'unavailable' as const })
  await assert.rejects(
    () => liveApproverOrNull({} as PrismaClient, ids, {}, resolve),
    (error: unknown) => error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable',
  )
})
