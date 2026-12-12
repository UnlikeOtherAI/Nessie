import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { resolveLiveOfferContext } from './app-setup.js'

const id = '00000000-0000-4000-8000-000000000001'
const original = () => AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'original-offer',
    uoaIdentity: { subject: 'original-person', organizationId: 'original-org', teamId: 'original-team',
      tokenVersion: 0, assuranceCredentialId: id } } })
const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000),
  entitlements: { kind: 'uoa' as const, organizationId: id, organizationRole: 'member',
    teamIds: [id], teamRoles: { [id]: 'member' }, userId: id } }

const fixture = async () => {
  let expires = false
  let consumed = 0
  let membershipReads = 0
  const receipt = Object.freeze({}) as HumanAuthorityReceipt
  const admission = Object.assign(async () => allowed, {
    prepare: async () => ({ decision: allowed, receipt }),
    consume: async (db: unknown, scope: { uoaIdentity?: unknown }, proof: HumanAuthorityReceipt) => {
      assert.equal(db, tx)
      assert.deepEqual(scope.uoaIdentity, original().actionContext.uoaIdentity)
      assert.equal(proof, receipt)
      consumed += 1
      return expires ? { status: 'expired' as const } : allowed
    },
  }) as HumanAuthorityAdmission
  const tx = {
    organization: { findUnique: async () => ({ externalOrgId: 'original-org' }) },
    channel: { findFirst: async () => ({ members: [{ userId: id }] }) },
    agent: { findFirst: async () => ({ id }) },
    organizationMember: { findUnique: async () => { membershipReads += 1; return null } },
  } as unknown as Prisma.TransactionClient
  const context = { channel: { id, organizationId: id, owningTeamId: id }, agentId: id,
    actorContext: original() } as unknown as BuiltinToolRuntimeContext
  const prepared = await prepareActorHumanAuthority(admission, original())
  assert.ok(prepared.actorContext)
  const member = { actorContext: prepared.actorContext, role: 'owner', userId: id }
  return { tx, context, member, expire: () => { expires = true },
    consumed: () => consumed, membershipReads: () => membershipReads }
}

test('app offer consumes original prepared proof under its transaction without a copied membership', async () => {
  const f = await fixture()
  const member = await resolveLiveOfferContext(f.tx, f.context, id, f.member)
  assert.equal(member.role, 'member')
  assert.equal(f.consumed(), 1)
  assert.equal(f.membershipReads(), 0)
})

test('serialized and newer-login substitutes cannot authorize an app offer', async () => {
  const f = await fixture()
  await assert.rejects(resolveLiveOfferContext(f.tx, f.context, id,
    { ...f.member, actorContext: JSON.parse(JSON.stringify(f.member.actorContext)) }), /original author/)
  const changed = { ...f.member.actorContext, actionContext: { ...f.member.actorContext.actionContext,
    uoaIdentity: { ...f.member.actorContext.actionContext.uoaIdentity!, assuranceCredentialId: 'new-login' } } }
  await assert.rejects(resolveLiveOfferContext(f.tx, f.context, id,
    { ...f.member, actorContext: changed }), /no longer have access/)
  assert.equal(f.consumed(), 0)
  assert.equal(f.membershipReads(), 0)
})

test('expired original admission cannot reach app offer effects', async () => {
  const f = await fixture()
  f.expire()
  await assert.rejects(resolveLiveOfferContext(f.tx, f.context, id, f.member), /original author/)
  assert.equal(f.consumed(), 1)
  assert.equal(f.membershipReads(), 0)
})
