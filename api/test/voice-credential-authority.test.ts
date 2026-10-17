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
type AllowedVoiceAuthorization = Extract<UoaRequestAuthorization, { status: 'allowed' }>

const allowedFor = (teamId: string, role: AllowedVoiceAuthorization['role'] = 'member'):
AllowedVoiceAuthorization => ({ status: 'allowed', role, teamRoles: { [teamId]: 'member' }, externalTeamIds: [teamId] })

dbTest('the signed-in enrolment route persists its original identity with the selected team', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const identity = await bindVoiceCredentialSeed(prisma, seeded)
    const app = Fastify()
    registerVoiceEnrolmentRoutes(app, { prisma, requireActorContext: () => ({
      actor: { actorId: seeded.userId, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: seeded.organizationId, projectId: seeded.projectId, teamId: seeded.teamId },
      actionContext: { sessionId: seeded.sessionId, uoaIdentity: identity },
    }) } as never)
    try {
      const response = await app.inject({ method: 'POST', url: '/api/voice/device-token',
        payload: { installationId: seeded.installationId } })
      assert.equal(response.statusCode, 201)
      const token = response.json().data.token as string
      const verified = await verifyVoiceDeviceCredential(prisma, token,
        async () => allowedFor(identity.teamId))
      assert.ok(verified.ok)
      assert.deepEqual(verified.credential.uoaIdentity, identity)
      assert.equal(verified.credential.teamId, seeded.teamId)
    } finally {
      await app.close()
    }
  }, { bound: true })
})

dbTest('legacy and malformed bound credentials require fresh provisioning without link backfill', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const identity = await bindVoiceCredentialSeed(prisma, seeded)
    let calls = 0
    const authorize = async () => { calls += 1; return allowedFor(identity.teamId) }
    for (const proof of [Prisma.DbNull, {}, { ...identity, tokenVersion: '4' },
      { ...identity, subject: 'different-person' }, { ...identity, organizationId: 'other-org' }]) {
      const minted = await mintVoiceDeviceCredential(prisma, { ...seeded, tokenVersion: 0 })
      await prisma.voiceDeviceCredential.update({ where: { id: minted.credential.id },
        data: { uoaIdentity: proof } })
      const result = await verifyVoiceDeviceCredential(prisma, minted.token, authorize)
      assert.equal(result.ok === false && result.code, 'VOICE_CREDENTIAL_REVOKED')
    }
    assert.equal(calls, 0, 'mutable linked identity cannot repair absent or invalid original proof')
    const provisioned = await mintVoiceDeviceCredential(prisma,
      { ...seeded, tokenVersion: 0, uoaIdentity: identity })
    assert.equal((await verifyVoiceDeviceCredential(prisma, provisioned.token, authorize)).ok, true)
    assert.equal(calls, 1)
  }, { bound: true })
})

dbTest('rotation retains the original tuple across account-link team and epoch drift', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const identity = await bindVoiceCredentialSeed(prisma, seeded)
    const minted = await mintVoiceDeviceCredential(prisma,
      { ...seeded, tokenVersion: 0, uoaIdentity: identity })
    await prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
      organizationId: seeded.organizationId, userId: seeded.userId, productSlug: 'nessie',
    } }, data: { activeTeamId: 'uoa-team-b', uoaTokenVersion: 99 } })
    const rotated = await rotateVoiceDeviceCredential(prisma, minted.credential)
    assert.deepEqual(rotated.credential.uoaIdentity, identity)
    let calls = 0
    const authorize = async (org: string, original: unknown) => {
      calls += 1
      assert.equal(org, identity.organizationId)
      assert.deepEqual(original, identity)
      return allowedFor(identity.teamId)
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
    const changedSubject = await verifyVoiceDeviceCredential(prisma, rotated.token, authorize)
    assert.equal(changedSubject.ok === false && changedSubject.code, 'VOICE_CREDENTIAL_REVOKED')
    assert.equal(calls, 1, 'a changed link cannot replace the original approving subject')
  }, { bound: true })
})

dbTest('live UOA roles and selected-team membership control a bound credential', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const identity = await bindVoiceCredentialSeed(prisma, seeded)
    const minted = await mintVoiceDeviceCredential(prisma,
      { ...seeded, tokenVersion: 0, uoaIdentity: identity })
    const assertNoCopiedMembership = async () => {
      assert.equal(await prisma.organizationMember.count({ where: {
        organizationId: seeded.organizationId, userId: seeded.userId,
      } }), 0)
      assert.equal(await prisma.teamMember.count({ where: {
        teamId: seeded.teamId, userId: seeded.userId,
      } }), 0)
    }
    await assertNoCopiedMembership()
    for (const role of ['admin', 'member']) {
      const verified = await verifyVoiceDeviceCredential(prisma, minted.token,
        async () => allowedFor(identity.teamId, role))
      assert.ok(verified.ok)
      assert.deepEqual(verified.actorContext.actor.roles, [role])
      assert.deepEqual(verified.actorContext.actionContext.uoaTeamRoles, { [identity.teamId]: 'member' })
      await assertNoCopiedMembership()
    }
    for (const externalTeamIds of [[`${identity.teamId}-other`], [], undefined]) {
      const result = await verifyVoiceDeviceCredential(prisma, minted.token,
        async () => ({ status: 'allowed', role: 'owner', externalTeamIds,
          teamRoles: { [identity.teamId]: 'owner' } }))
      assert.equal(result.ok === false && result.code, 'VOICE_CREDENTIAL_REVOKED')
    }
    const allowed = allowedFor(identity.teamId)
    const selectedTeam = { organizationId: seeded.organizationId,
      externalOrganizationId: identity.organizationId, teamId: seeded.teamId }
    assert.equal(await admitsUoaSelectedTeam(prisma, { ...selectedTeam, teamId: undefined }, allowed), false)
    assert.equal(await admitsUoaSelectedTeam(prisma,
      { ...selectedTeam, organizationId: '00000000-0000-4000-8000-000000000001' }, allowed), false)
    await prisma.team.update({ where: { id: seeded.teamId }, data: { organizationWide: true } })
    assert.equal(await admitsUoaSelectedTeam(prisma,
      selectedTeam, allowed), true,
    'organization-wide metadata cannot replace exact UOA team membership')
    assert.equal(await admitsUoaSelectedTeam(prisma,
      selectedTeam,
      { ...allowed, externalTeamIds: [] }), false,
    'an organization-wide bound team still requires live UOA team membership')
    await assert.rejects(prisma.team.update({ where: { id: seeded.teamId }, data: { systemManaged: true } }),
      /UOA team identity and anchor are immutable/i,
      'a bound UOA team cannot be rewritten as a product system team')
    const remainsBound = await verifyVoiceDeviceCredential(prisma, minted.token,
      async () => allowedFor(identity.teamId))
    assert.ok(remainsBound.ok, 'a refused hierarchy rewrite leaves the live member admitted')
  }, { bound: true })
})

dbTest('unbound local pairing and rotation do not contact UOA', async () => {
  await withVoiceCredentialSeed(async (prisma, seeded) => {
    const minted = await mintVoiceDeviceCredential(prisma, { ...seeded, tokenVersion: 0 })
    const rotated = await rotateVoiceDeviceCredential(prisma, minted.credential)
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
    const minted = await mintVoiceDeviceCredential(prisma,
      { ...seeded, tokenVersion: 0, uoaIdentity: identity })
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
    app.post('/api/voice/sessions/:id/usage', { config: { voiceCredential: true } }, async () => {
      reached += 1
      return { reached: true }
    })
    try {
      const request = () => app.inject({ method: 'POST', url: '/api/voice/sessions/test/usage',
        headers: { authorization: `Bearer ${minted.token}` } })
      const outage = await request()
      assert.equal(outage.statusCode, 503)
      assert.equal(outage.json().error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
      assert.equal(reached, 0)
      assert.equal((await prisma.voiceDeviceCredential.findUniqueOrThrow({
        where: { id: minted.credential.id },
      })).revokedAt, null)
      standing = allowedFor(identity.teamId)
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
  }, { bound: true })
})
