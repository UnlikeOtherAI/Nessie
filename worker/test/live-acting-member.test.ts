import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { resolveLiveActingMember } from '../src/run/pa-tools/access.js'
import { createWorkerHumanAuthority, HumanAuthorityDeferredError } from '../src/run/human-authority.js'
import { createBoundWorkerAuthorityFixture } from '../src/run/uoa-human-authority.fixture.js'
import { prepareLocalFixtureActor } from '../src/run/local-human-authority.fixture.js'

const contextOf = async (f: ReturnType<typeof createBoundWorkerAuthorityFixture>) => ({
  prisma: f.prisma, actorContext: await f.prepare(),
  channel: { organizationId: f.organizationId, owningTeamId: f.teamId },
})
const denied = (error: unknown) => error instanceof HumanAuthorityDeferredError && error.authorityStatus === 'denied'

test('fresh UOA role replaces stale owner claims without reading a local mirror', async () => {
  for (const role of ['member', 'admin']) {
    const f = createBoundWorkerAuthorityFixture()
    f.state.role = role
    const member = await resolveLiveActingMember(await contextOf(f))
    assert.equal(member.role, role)
    assert.equal(member.isOrganizationAdmin, role === 'admin')
    assert.deepEqual(member.actorContext.actor.roles, [role])
    assert.equal(member.actorContext.actor.actorId, f.userId)
    assert.equal(member.actorContext.tenant.teamId, f.teamId)
  }
})

test('revoked selected team or missing asserted identity fails closed', async () => {
  const f = createBoundWorkerAuthorityFixture(), context = await contextOf(f)
  // The revocation consumer withdraws this exact source custody, independently of newer logins.
  f.credential.revokedAt = new Date()
  await assert.rejects(resolveLiveActingMember(context), denied)
  const missing = createBoundWorkerAuthorityFixture(), missingContext = await contextOf(missing)
  delete missingContext.actorContext.actionContext.uoaIdentity
  await assert.rejects(resolveLiveActingMember(missingContext), denied)
})

test('unavailable UOA is not a local-authority fallback and the same source recovers', async () => {
  const f = createBoundWorkerAuthorityFixture()
  f.state.httpStatus = 503
  const actor = structuredClone(f.actor)
  const admit = createWorkerHumanAuthority({ prisma: f.prisma, humanAuthorityAdmission: f.admission }, actor)
  await assert.rejects(admit(), (error: unknown) => error instanceof HumanAuthorityDeferredError
    && error.authorityStatus === 'unavailable')
  f.state.httpStatus = 200
  await admit()
  assert.equal((await resolveLiveActingMember({ prisma: f.prisma, actorContext: actor,
    channel: { organizationId: f.organizationId, owningTeamId: f.teamId } })).role, 'member')
})

test('genuine unbound local mode retains current local roles and revocation', async () => {
  const f = createBoundWorkerAuthorityFixture()
  let deactivated = false
  const prisma = { organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
    organizationMember: { findFirst: async () => deactivated ? null : { id: 'local-member' },
      findUnique: async () => ({ role: 'admin', deactivatedAt: deactivated ? new Date() : null }) },
  } as unknown as PrismaClient
  const raw = AuthorizedActionContextSchema.parse({ ...f.actor, actionContext: { requestId: 'local' } })
  const context = { prisma, actorContext: await prepareLocalFixtureActor(prisma, raw),
    channel: { organizationId: f.organizationId, owningTeamId: f.teamId } }
  assert.equal((await resolveLiveActingMember(context)).role, 'admin')
  deactivated = true
  await assert.rejects(resolveLiveActingMember(context), denied)
  deactivated = false
  const configured = createUoaHumanAdmission(prisma, { uoaConfigured: true })
  assert.equal((await prepareActorHumanAuthority(configured, raw)).decision.status, 'denied')
})
