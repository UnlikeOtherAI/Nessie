import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { revalidateRealtimeActor } from '../src/services/realtime-actor-admission.js'
import type { UoaRequestAuthorization } from '../src/services/uoa-request-authorization.js'

test('an existing socket’s snapshot authority follows upstream roles and selected-team revocation', async () => {
  const identity = { subject: 'person', organizationId: 'org-uoa', teamId: 'team-uoa', tokenVersion: 2 }
  const actor = { tenant: { organizationId: 'org-local', teamId: 'selected-team' },
    actor: { actorId: 'person-local', actorType: 'user', roles: ['owner'] },
    actionContext: { requestId: 'stream', uoaIdentity: identity } } as AuthorizedActionContext
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'org-uoa' }) },
    team: { findFirst: async () => ({ externalTeamId: 'team-uoa', organizationWide: false }) },
    organizationMember: { findUnique: async () => { assert.fail('the local owner projection is not authority') } },
  } as unknown as PrismaClient
  let live: UoaRequestAuthorization = { status: 'allowed', role: 'member', externalTeamIds: ['team-uoa'] }
  const authorize = async (_org: string, actual: unknown) => { assert.deepEqual(actual, identity); return live }
  assert.deepEqual(await revalidateRealtimeActor(prisma, actor, authorize), live)
  live = { status: 'allowed', role: 'owner', externalTeamIds: [] }
  assert.deepEqual(await revalidateRealtimeActor(prisma, actor, authorize), { status: 'forbidden' })
  live = { status: 'unavailable' }
  assert.deepEqual(await revalidateRealtimeActor(prisma, actor, authorize), live)
  live = { status: 'allowed', role: 'member', externalTeamIds: ['team-uoa'] }
  assert.equal((await revalidateRealtimeActor(prisma, actor, authorize)).status, 'allowed')
  assert.deepEqual(actor.actor.roles, ['owner'], 'revalidation never overwrites persisted login claims')
})
