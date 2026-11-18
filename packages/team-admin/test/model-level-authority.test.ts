import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  prepareActorHumanAuthority,
  type HumanAuthorityDecision,
  type HumanAuthorityReceipt,
} from '@nessie/runtime'

import { isModelLevelAdmin } from '../src/model-level-access.js'

const actor = (teamRole: string | null, organizationRole = 'member'): AuthorizedActionContext => ({
  actor: { actorId: 'person', actorType: 'user', roles: [organizationRole] },
  tenant: { organizationId: 'organisation', teamId: 'team' },
  actionContext: {
    requestId: 'model-level-authority',
    uoaIdentity: { subject: 'subject', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 1 },
    uoaTeamRoles: teamRole ? { 'uoa-team': teamRole } : {},
  },
})

const admit = async (
  source: AuthorizedActionContext,
  teamRoles: Record<string, string> = source.actionContext.uoaTeamRoles ?? {},
  organizationRole = source.actor.roles?.[0] ?? 'member',
) => {
  const decision: HumanAuthorityDecision = { status: 'allowed', recheckBy: null, entitlements: {
    kind: 'uoa', organizationId: 'organisation', userId: 'person', organizationRole,
    teamIds: ['team'], teamRoles,
  } }
  const receipt = {} as HumanAuthorityReceipt
  const admission = Object.assign(async () => decision, {
    prepare: async () => ({ decision, receipt }),
    consume: async () => decision,
  })
  const prepared = await prepareActorHumanAuthority(admission, source)
  assert.ok(prepared.actorContext)
  return prepared.actorContext
}

const fixture = (bound: boolean, localRole = 'admin') => {
  let localReads = 0
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: bound ? 'uoa-org' : null }) },
    team: { findFirst: async () => ({ externalTeamId: 'uoa-team' }) },
    organizationMember: { findFirst: async () => { localReads += 1; return { role: localRole } } },
    teamMember: { findFirst: async () => { localReads += 1; return { role: localRole } } },
  } as unknown as PrismaClient
  const check = (sourceActor?: AuthorizedActionContext, isOrganizationAdmin?: boolean) => isModelLevelAdmin(prisma, {
    organizationId: 'organisation', teamId: 'team', userId: 'person',
    sourceActor, ...(isOrganizationAdmin === undefined ? {} : { isOrganizationAdmin }),
  })
  return { check, localReads: () => localReads }
}

test('UOA level access admits current team admins without a local copy or captured role map', async () => {
  const f = fixture(true, 'member')
  assert.equal(await f.check(await admit(actor(null), { 'uoa-team': 'admin' })), true)
  assert.equal(await f.check(await admit(actor(null), { 'uoa-team': 'owner' })), true)
  assert.equal(f.localReads(), 0)
})

test('the admission receipt overrides stale local and captured admin roles', async () => {
  const f = fixture(true)
  assert.equal(await f.check(await admit(actor('admin', 'owner'), { 'uoa-team': 'member' }, 'member'), true), false)
  assert.equal(await f.check(await admit(actor('admin'), {})), false)
  assert.equal(await f.check(await admit(actor('admin'), { 'another-team': 'admin' })), false)
  assert.equal(f.localReads(), 0)
})

test('serialized or mismatched UOA actors cannot replace a process-local admission', async () => {
  const f = fixture(true)
  assert.equal(await f.check(), false)
  assert.equal(await f.check(actor('admin', 'owner')), false)
  const admitted = await admit(actor(null, 'owner'))
  assert.equal(await f.check(admitted), true)
  assert.equal(await f.check(JSON.parse(JSON.stringify(admitted))), false)
  assert.equal(await f.check({ ...admitted, tenant: { ...admitted.tenant, organizationId: 'other' } }), false)
  assert.equal(await f.check({ ...admitted, actor: { ...admitted.actor, actorId: 'other' } }), false)
  assert.equal(f.localReads(), 0)
})

test('local installs retain their own membership authority', async () => {
  assert.equal(await fixture(false).check(), true)
  assert.equal(await fixture(false, 'member').check(undefined, false), false)
  assert.equal(await fixture(false, 'owner').check(undefined, false), true)
})
