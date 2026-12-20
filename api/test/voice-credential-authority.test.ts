import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { Prisma } from '@prisma/client'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerVoiceEnrolmentRoutes } from '../src/routes/voice-enrolment.js'
import type { UoaRequestAuthorization } from '../src/services/uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from '../src/services/uoa-selected-team-admission.js'
import {
  mintVoiceDeviceCredential, rotateVoiceDeviceCredential, verifyVoiceDeviceCredential,
} from '../src/services/voice/voice-device-credential.js'
import { bindVoiceCredentialSeed, withVoiceCredentialSeed } from './support/voice-credential-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const memberOfTeam = (teamId: string): UoaRequestAuthorization => ({
  status: 'allowed', role: 'member', teamRoles: { [teamId]: 'member' }, externalTeamIds: [teamId],
})

dbTest('the signed-in enrolment route persists its original identity with the selected team', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const identity = await bindVoiceCredentialSeed(prisma, seeded)
    const allowed = memberOfTeam(identity.teamId)
    const app = Fastify()
    registerVoiceEnrolmentRoutes(app, { prisma, requireActorContext: () => ({
      actor: { actorId: seeded.userId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: seeded.organizationId, projectId: seeded.projectId, teamId: seeded.teamId },
      actionContext: { sessionId: seeded.sessionId, uoaIdentity: identity },
    }) } as never, async () => allowed)
    try {
      const response = await app.inject({ method: 'POST', url: '/api/v1/messaging/voice/device-token',
        payload: { installationId: seeded.installationId } })
      assert.equal(response.statusCode, 201)
      const token = response.json().data.token as string
      const verified = await verifyVoiceDeviceCredential(prisma, token, async () => allowed)
      assert.ok(verified.ok)
      assert.deepEqual(verified.credential.uoaIdentity, identity)
      assert.equal(verified.credential.teamId, seeded.teamId)
    } finally {
      await app.close()
    }
  })
})

dbTest('legacy and malformed bound credentials require fresh provisioning without link backfill', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const identity = await bindVoiceCredentialSeed(prisma, seeded)
    const allowed = memberOfTeam(identity.teamId)
    let calls = 0
    const authorize = async () => { calls += 1; return allowed }
    for (const proof of [Prisma.DbNull, {}, { ...identity, tokenVersion: '4' },
      { ...identity, subject: 'different-person' }, { ...identity, organizationId: 'other-org' }]) {
      const minted = await mintVoiceDeviceCredential(prisma,
        { ...seeded, tokenVersion: 0, uoaIdentity: identity }, async () => allowed)
      await prisma.voiceDeviceCredential.update({ where: { id: minted.credential.id },
        data: { uoaIdentity: proof } })
      const result = await verifyVoiceDeviceCredential(prisma, minted.token, authorize)
      assert.equal(result.ok === false && result.code, 'VOICE_CREDENTIAL_REVOKED')
    }
    assert.equal(calls, 0, 'mutable linked identity cannot repair absent or invalid original proof')
    const provisioned = await mintVoiceDeviceCredential(prisma,
      { ...seeded, tokenVersion: 0, uoaIdentity: identity }, async () => allowed)
    assert.equal((await verifyVoiceDeviceCredential(prisma, provisioned.token, authorize)).ok, true)
    assert.equal(calls, 1)
  })
})

dbTest('rotation retains the original tuple across account-link team and epoch drift', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const identity = await bindVoiceCredentialSeed(prisma, seeded)
    const allowed = memberOfTeam(identity.teamId)
    const minted = await mintVoiceDeviceCredential(prisma,
      { ...seeded, tokenVersion: 0, uoaIdentity: identity }, async () => allowed)
    await prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
      organizationId: seeded.organizationId, userId: seeded.userId, productSlug: 'nessie',
    } }, data: { activeTeamId: 'uoa-team-b', uoaTokenVersion: 99 } })
    const rotated = await rotateVoiceDeviceCredential(prisma, minted.credential,
      async () => allowed)
    assert.deepEqual(rotated.credential.uoaIdentity, identity)
    let calls = 0
    const authorize = async (org: string, original: unknown) => {
      calls += 1
      assert.equal(org, identity.organizationId)
      assert.deepEqual(original, identity)
      return allowed
    }
    const verified = await verifyVoiceDeviceCredential(prisma, rotated.token, authorize)
    assert.ok(verified.ok)
    assert.deepEqual(verified.actorContext.actionContext.uoaIdentity, identity)
    assert.equal(verified.actorContext.tenant.teamId, seeded.teamId)
    assert.equal(calls, 1)
    const previous = await verifyVoiceDeviceCredential(prisma, minted.token, authorize)
    assert.equal(previous.ok === false && previous.code, 'VOICE_CREDENTIAL_REVOKED')
    assert.equal(calls, 1)
    await prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
      organizationId: seeded.organizationId, userId: seeded.userId, productSlug: 'nessie',
    } }, data: { uoaSub: 'replacement-subject' } })
    await prisma.user.update({ where: { id: seeded.userId }, data: { uoaSub: 'replacement-subject' } })
    const changedSubject = await verifyVoiceDeviceCredential(prisma, rotated.token, authorize)
    assert.equal(changedSubject.ok === false && changedSubject.code, 'VOICE_CREDENTIAL_REVOKED')
    assert.equal(calls, 1, 'a changed link cannot replace the original approving subject')
  })
})

dbTest('live UOA roles and selected-team membership control a bound credential', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const identity = await bindVoiceCredentialSeed(prisma, seeded)
    const allowed = memberOfTeam(identity.teamId)
    const minted = await mintVoiceDeviceCredential(prisma,
      { ...seeded, tokenVersion: 0, uoaIdentity: identity }, async () => allowed)
    // Stale local authority is deliberately opposite to UOA's current role.
    await prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: seeded.organizationId, userId: seeded.userId,
    } }, data: { deactivatedAt: new Date(), role: 'owner' } })
    for (const role of ['admin', 'member']) {
      const verified = await verifyVoiceDeviceCredential(prisma, minted.token,
        async () => ({ ...allowed, role }))
      assert.ok(verified.ok)
      assert.deepEqual(verified.actorContext.actor.roles, [role])
      assert.deepEqual(verified.actorContext.actionContext.uoaTeamRoles, { [identity.teamId]: 'member' })
    }
    for (const externalTeamIds of [['uoa-team-b'], [], undefined]) {
      const result = await verifyVoiceDeviceCredential(prisma, minted.token,
        async () => ({ status: 'allowed', role: 'owner', externalTeamIds,
          teamRoles: { [identity.teamId]: 'owner' } }))
      assert.equal(result.ok === false && result.code, 'VOICE_CREDENTIAL_REVOKED')
    }
    const externalOrganizationId = identity.organizationId
    const { organizationId, teamId, userId } = seeded
    assert.equal(await admitsUoaSelectedTeam(prisma,
      { organizationId, externalOrganizationId, userId }, allowed), false)
    assert.equal(await admitsUoaSelectedTeam(prisma, { externalOrganizationId, teamId, userId,
      organizationId: '00000000-0000-4000-8000-000000000001' }, allowed), false)
    await prisma.team.update({ where: { id: seeded.teamId }, data: { systemManaged: true } })
    const system = await verifyVoiceDeviceCredential(prisma, minted.token, async () => allowed)
    assert.equal(system.ok === false && system.code, 'VOICE_CREDENTIAL_REVOKED')
  })
})

dbTest('unbound local pairing and rotation do not contact UOA', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const minted = await mintVoiceDeviceCredential(prisma,
        { ...seeded, tokenVersion: 0 }, async () => { throw new Error('local pairing must not call UOA') })
    const rotated = await rotateVoiceDeviceCredential(prisma, minted.credential,
      async () => { throw new Error('local rotation must not call UOA') })
    const verified = await verifyVoiceDeviceCredential(prisma, rotated.token,
      async () => { throw new Error('local pairing must not call UOA') })
    assert.ok(verified.ok)
    assert.deepEqual(verified.actorContext.actor.roles, ['owner'])
    assert.equal(verified.actorContext.actionContext.uoaIdentity, undefined)
    assert.equal(verified.actorContext.tenant.teamId, seeded.teamId)
  })
})

dbTest('the real voice auth hook returns retryable 503, recovers, and reserves 401 for revocation', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const identity = await bindVoiceCredentialSeed(prisma, seeded)
    const allowed = memberOfTeam(identity.teamId)
    const minted = await mintVoiceDeviceCredential(prisma,
      { ...seeded, tokenVersion: 0, uoaIdentity: identity }, async () => allowed)
    let standing: UoaRequestAuthorization = { status: 'unavailable' }
    let reached = 0
    const app = Fastify()
    registerGlobalAuthHook(app, {
      authenticateRequest: async () => { throw new Error('voice cannot fall through to session auth') },
      authorizeUoaRequest: async (_org, proof) => { assert.deepEqual(proof, identity); return standing },
      config: { api: { rateLimit: {} } } as never,
      rateLimiter: { guard: async () => ({ allowed: true }) } as never,
      prisma,
    })
    app.post('/api/v1/messaging/voice/sessions/:id/usage', { config: { voiceCredential: true } }, async () => {
      reached += 1
      return { reached: true }
    })
    try {
      const request = () => app.inject({ method: 'POST', url: '/api/v1/messaging/voice/sessions/test/usage',
        headers: { authorization: `Bearer ${minted.token}` } })
      const outage = await request()
      assert.equal(outage.statusCode, 503)
      assert.equal(outage.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
      assert.equal(reached, 0)
      assert.equal((await prisma.voiceDeviceCredential.findUniqueOrThrow({
        where: { id: minted.credential.id },
      })).revokedAt, null)
      standing = allowed
      assert.equal((await request()).statusCode, 200)
      assert.equal(reached, 1)
      standing = { status: 'forbidden' }
      const refusal = await request()
      assert.equal(refusal.statusCode, 401)
      assert.equal(refusal.json().error.code, 'VOICE_CREDENTIAL_REVOKED')
      assert.equal(reached, 1)
    } finally {
      await app.close()
    }
  })
})
