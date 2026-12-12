import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { HumanAuthorityAdmission, HumanAuthorityReceipt } from '@nessie/runtime'
import { ApprovalEffectAuthorityDenied, prepareApprovalEffectActor } from '../src/services/approval-effect-authority.js'

const id = '00000000-0000-4000-8000-000000000001'
const actor = () => AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id, roles: ['owner'] },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'saved-decision',
    uoaIdentity: { subject: 'person', organizationId: 'org', teamId: 'team', tokenVersion: 1,
      assuranceCredentialId: id } } })
const db = (bound = true, membership: unknown = null) => ({
  organization: { findUnique: async () => ({ externalOrgId: bound ? 'org' : null }) },
  organizationMember: { findUnique: async () => membership },
}) as unknown as PrismaClient

test('a saved approval requires its original proof and replaces durable roles with current authority', async () => {
  let prepared = 0
  let consumed = 0
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000),
    entitlements: { kind: 'uoa' as const, organizationId: id, userId: id, organizationRole: 'member',
      teamIds: [id], teamRoles: { team: 'member' } } }
  const admission = Object.assign(async () => allowed, {
    prepare: async (scope: { uoaIdentity?: unknown }) => {
      prepared++
      assert.deepEqual(scope.uoaIdentity, actor().actionContext.uoaIdentity)
      return { decision: allowed, receipt: {} as HumanAuthorityReceipt }
    }, consume: async () => { consumed++; return allowed },
  }) as HumanAuthorityAdmission
  const result = await prepareApprovalEffectActor(db(), actor(), admission)
  assert.equal(prepared, 1)
  assert.equal(consumed, 1)
  assert.deepEqual(result.actor.roles, ['member'])
  assert.deepEqual(result.actionContext.uoaIdentity, actor().actionContext.uoaIdentity)
  await assert.rejects(prepareApprovalEffectActor(db(), actor()), /unavailable/)
})

test('revoked or unavailable original approval authority cannot be replaced during retry', async () => {
  for (const status of ['denied', 'unavailable'] as const) {
    const decision = status === 'denied' ? { status, interactionRequired: true } : { status }
    const admission = Object.assign(async () => decision, {
      prepare: async () => ({ decision }), consume: async () => { throw new Error('no receipt') },
    }) as HumanAuthorityAdmission
    await assert.rejects(prepareApprovalEffectActor(db(), actor(), admission), (error: unknown) => {
      assert.ok(error instanceof Error)
      assert.equal(error instanceof ApprovalEffectAuthorityDenied, status === 'denied')
      assert.match(error.message, status === 'denied' ? /no longer entitled/ : /unavailable/)
      return true
    })
  }
})

test('local decisions require a current local membership and never accept a bound principal mirror', async () => {
  const local = actor()
  delete local.actionContext.uoaIdentity
  const member = { role: 'member', deactivatedAt: null, user: { uoaSub: null } }
  assert.deepEqual((await prepareApprovalEffectActor(db(false, member), local)).actor.roles, ['member'])
  for (const invalid of [null, { ...member, deactivatedAt: new Date() },
    { ...member, user: { uoaSub: 'bound-person' } }]) {
    await assert.rejects(prepareApprovalEffectActor(db(false, invalid), local), /no longer entitled/)
  }
})
