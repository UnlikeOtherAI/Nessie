import assert from 'node:assert/strict'
import test from 'node:test'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { prepareActorHumanAuthority, consumeActorHumanAuthority, prepareDerivedActorHumanAuthority,
  readPreparedActorHumanEntitlements } from '../src/actor-human-authority.js'
import type { HumanAuthorityAdmission, HumanAuthorityAdmissionDb, HumanAuthorityReceipt } from '../src/uoa-human-admission.js'

const id = '00000000-0000-4000-8000-000000000001'
const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
  tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'fixture',
    uoaIdentity: { subject: 'person', organizationId: 'org', teamId: 'team', tokenVersion: 3,
      assuranceCredentialId: id } } })
const fixture = () => {
  const receipt = Object.freeze({}) as HumanAuthorityReceipt
  let consumes = 0
  const decision = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 60_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, organizationRole: 'member', teamIds: [id], teamRoles: {}, userId: id } }
  const admission = Object.assign(async () => decision, {
    prepare: async () => ({ decision, receipt }),
    consume: async (_db: unknown, _scope: unknown, original: HumanAuthorityReceipt) => {
      consumes += 1
      assert.equal(original, receipt)
      return decision
    },
  }) as HumanAuthorityAdmission
  return { admission, count: () => consumes }
}

test('trusted actor spreads preserve the carrier while serialization and schema parsing discard it', async () => {
  const f = fixture()
  const prepared = await prepareActorHumanAuthority(f.admission, actor)
  assert.ok(prepared.actorContext)
  const db = {} as HumanAuthorityAdmissionDb
  const spread = { ...prepared.actorContext, actionContext: { ...prepared.actorContext.actionContext } }
  assert.equal((await consumeActorHumanAuthority(db, spread)).status, 'allowed')
  assert.equal((await consumeActorHumanAuthority(db, JSON.parse(JSON.stringify(spread)))).status, 'expired')
  assert.equal((await consumeActorHumanAuthority(db, AuthorizedActionContextSchema.parse(spread))).status, 'expired')
  assert.equal(f.count(), 1)
  assert.equal(JSON.stringify(spread).includes('receipt'), false)
})

test('a read reuses only its admitted decision, without mutation, serialization or scope borrowing', async () => {
  const f = fixture()
  const prepared = await prepareActorHumanAuthority(f.admission, actor)
  const carried = prepared.actorContext!
  assert.equal(readPreparedActorHumanEntitlements(carried)?.kind, 'uoa')
  assert.equal(f.count(), 0, 'reading the same admitted request does not consume authority twice')
  if (prepared.decision.status === 'allowed' && prepared.decision.entitlements.kind === 'uoa') {
    prepared.decision.entitlements.organizationRole = 'owner'
    assert.equal(readPreparedActorHumanEntitlements(carried)?.kind === 'uoa'
      && (readPreparedActorHumanEntitlements(carried) as { organizationRole: string }).organizationRole, 'member')
  }
  assert.equal(readPreparedActorHumanEntitlements(JSON.parse(JSON.stringify(carried))), undefined)
  assert.equal(readPreparedActorHumanEntitlements({ ...carried,
    tenant: { ...carried.tenant, teamId: '00000000-0000-4000-8000-000000000002' } }), undefined)
})

test('a carried receipt refuses changed actor, tenant, selected team, subject and proof', async () => {
  const f = fixture()
  const prepared = await prepareActorHumanAuthority(f.admission, actor)
  const carried = prepared.actorContext!
  const other = '00000000-0000-4000-8000-000000000002'
  const changed: AuthorizedActionContext[] = [
    { ...carried, actor: { ...carried.actor, actorId: other } },
    { ...carried, tenant: { ...carried.tenant, organizationId: other } },
    { ...carried, tenant: { ...carried.tenant, teamId: other } },
    { ...carried, actionContext: { ...carried.actionContext, teamId: other } },
    { ...carried, actionContext: { ...carried.actionContext, effectiveUserId: other } },
    ...[{ subject: 'other' }, { organizationId: 'other' }, { teamId: 'other' },
      { tokenVersion: 4 }, { assuranceCredentialId: other }].map(change => ({ ...carried,
      actionContext: { ...carried.actionContext,
        uoaIdentity: { ...carried.actionContext.uoaIdentity!, ...change } } })),
  ]
  for (const candidate of changed) assert.equal((await consumeActorHumanAuthority(
    {} as HumanAuthorityAdmissionDb, candidate)).status, 'expired')
  assert.equal(f.count(), 0)
})


test('explicit derivation preserves only the original human and exact proof scope', async () => {
  const f = fixture()
  const agent = { ...actor, actor: { actorType: 'agent' as const, actorId: id },
    actionContext: { ...actor.actionContext, effectiveUserId: id } }
  const source = (await prepareActorHumanAuthority(f.admission, agent)).actorContext!
  const target = { ...actor, actionContext: { ...source.actionContext } }
  assert.equal((await prepareDerivedActorHumanAuthority(source, target)).decision.status, 'allowed')
  const other = '00000000-0000-4000-8000-000000000002'
  for (const changed of [
    { ...target, actor: { ...target.actor, actorId: other } },
    { ...target, tenant: { ...target.tenant, organizationId: other } },
    { ...target, tenant: { ...target.tenant, teamId: other } },
    { ...target, actionContext: { ...target.actionContext,
      uoaIdentity: { ...target.actionContext.uoaIdentity!, assuranceCredentialId: other } } },
  ]) assert.equal((await prepareDerivedActorHumanAuthority(source, changed)).decision.status, 'denied')
  assert.equal((await prepareDerivedActorHumanAuthority(
    JSON.parse(JSON.stringify(source)), target)).decision.status, 'denied')
})
