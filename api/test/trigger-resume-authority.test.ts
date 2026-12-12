import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { prepareTriggerResume } from '../src/services/trigger-resume-authority.js'

const origin = {
  organizationId: randomUUID(), teamId: randomUUID(), userId: randomUUID(),
  uoaIdentity: { subject: 'saved-grantor', organizationId: 'original-org', teamId: 'original-team',
    tokenVersion: 3, assuranceCredentialId: randomUUID() },
}
const input = {
  agent: { id: randomUUID(), organizationId: origin.organizationId, agentKind: 'shared' as const },
  config: { createdByUserId: origin.userId, launchOrigin: origin }, healthReason: null,
  organizationId: origin.organizationId, targetChannelId: randomUUID(), targetThreadId: randomUUID(),
  type: 'interval' as const,
}
const db = {
  organization: { findUniqueOrThrow: async () => ({ externalOrgId: 'original-org' }) },
  thread: { findFirst: async () => ({ id: input.targetThreadId }) },
  agentBinding: { findFirst: async () => ({ id: input.agent.id }) },
} as unknown as PrismaClient
const tx = { channelMember: { count: async () => 1 } } as unknown as Prisma.TransactionClient
const allowed = { status: 'allowed', entitlements: { kind: 'uoa', userId: origin.userId,
  organizationId: origin.organizationId, teamIds: [origin.teamId], organizationRole: 'member',
  teamRoles: { [origin.teamId]: 'member' } }, recheckBy: null } as const

test('resume verifies the saved grantor without local membership rows and consumes the same receipt at activation', async () => {
  const receipt = {}
  let revoked = false
  const admission = {
    prepare: async (scope: unknown, options: unknown) => {
      assert.deepEqual(scope, origin)
      assert.deepEqual(options, { fresh: true })
      return { receipt, decision: allowed }
    },
    consume: async (client: unknown, scope: unknown, proof: unknown) => {
      assert.equal(client, tx)
      assert.deepEqual(scope, origin)
      assert.equal(proof, receipt)
      return revoked ? { status: 'denied', interactionRequired: true } : allowed
    },
  } as unknown as HumanAuthorityAdmission
  const verify = await prepareTriggerResume(db, input, admission)
  assert.ok(verify)
  await verify(tx)
  revoked = true
  await assert.rejects(verify(tx), /no longer active/)
})

test('local membership cannot reactivate a UOA trigger with a denied grant', async () => {
  const mirrors = { findFirst: async () => ({ id: origin.userId }) }
  const stale = { ...db, organizationMember: mirrors, team: mirrors } as unknown as PrismaClient
  const denied = { prepare: async () => ({ decision: { status: 'denied', interactionRequired: true } }) }
  await assert.rejects(prepareTriggerResume(stale, input, denied as unknown as HumanAuthorityAdmission),
    /original trigger grant/)
})
