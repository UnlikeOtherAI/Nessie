import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { loadConfig } from '@nessie/config'
import { createUoaRefreshCallbacks } from '../src/services/uoa-refresh-coordinator.js'
import { UoaSessionRefreshError } from '../src/services/uoa-session.js'
import { replyToRefreshError } from '../src/routes/auth-refresh.js'
import { consumeRefreshToken, hashRefreshToken } from '../src/services/refresh-token.js'
import { prepareUoaLocalSessionBindingRoster } from '../src/services/uoa-session-context.js'
import { AUTH_SECRET, createBoundPrincipal, DAY_MS, issueUoaFamily } from './refresh-token-uoa-fixtures.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('UOA refresh roster expiry is retryable and recovers the same family', async (t) => {
  const prisma = new PrismaClient()
  const uoaPrincipal = await createBoundPrincipal(prisma)
  t.after(async () => {
    await prisma.organization.delete({ where: { id: uoaPrincipal.organizationId } }).catch(() => undefined)
    await prisma.user.delete({ where: { id: uoaPrincipal.userId } }).catch(() => undefined)
    await prisma.$disconnect()
  })

  await t.test('an expired prepared roster returns retryable refresh without retiring its family', async () => {
    const upstreamPredecessor = `uoa-expiry-${randomUUID()}`
    const upstreamSuccessor = `uoa-successor-${randomUUID()}`
    const issued = await issueUoaFamily(prisma, uoaPrincipal, upstreamPredecessor)
    const issuedRow = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(issued.rawToken) },
    })
    const identity = {
      organizationId: uoaPrincipal.externalOrgId,
      subject: uoaPrincipal.subject,
      teamId: uoaPrincipal.externalTeamId,
      tokenVersion: 7,
    }
    const envKeys = [
      'UOA_BASE_URL', 'UOA_CLIENT_SECRET', 'UOA_CONFIG_JWT_KID', 'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
      'UOA_CONFIG_URL', 'UOA_DOMAIN', 'UOA_JWKS_URL', 'UOA_REDIRECT_URL',
    ]
    const previousEnv = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]))
    const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'pem', type: 'pkcs8',
    })
    Object.assign(process.env, {
      UOA_BASE_URL: 'https://uoa.example.test',
      UOA_CLIENT_SECRET: 'prepared-roster-expiry-fixture',
      UOA_CONFIG_JWT_KID: `expiry-${randomUUID()}`,
      UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
      UOA_CONFIG_URL: 'https://nessie.example.test/config',
      UOA_DOMAIN: 'nessie.example.test',
      UOA_JWKS_URL: 'https://nessie.example.test/.well-known/jwks.json',
      UOA_REDIRECT_URL: 'https://app.example.test/auth/uoa/callback',
    })
    const rosterDeps = {
      fetchImpl: async () => Response.json({
        data: [{ subject: uoaPrincipal.subject, status: 'ACTIVE', orgRole: 'member',
          teamRole: 'member', identity: { displayName: 'Live member' } }],
        meta: { hasMore: false },
      }),
      resolveHost: async () => ['8.8.8.8'],
      uoaConfigured: true,
    }
    const callbacks = createUoaRefreshCallbacks(prisma, { onSystemAgentsBootstrapError: () => undefined })
    let rotationError: unknown
    try {
      try {
        await consumeRefreshToken(prisma, {
        authSecret: AUTH_SECRET,
        encryption: AUTH_SECRET,
        rawToken: issued.rawToken,
        ttlSeconds: 3_600,
        refreshUoaSession: async (input) => {
          assert.equal(input.refreshToken, upstreamPredecessor)
          return {
            accessToken: 'expired-attempt-access-token',
            identity,
            refreshToken: upstreamSuccessor,
            refreshTokenExpiresAt: new Date(Date.now() + DAY_MS),
          }
        },
        prepareUoaSessionBinding: async (input) => {
          const receipt = await prepareUoaLocalSessionBindingRoster(prisma, {
            identity: input.nextIdentity,
            previousIdentity: input.previousIdentity,
            userId: input.userId,
          }, rosterDeps)
          await delay(1_050)
          return receipt
        },
        advanceUoaSessionBinding: callbacks.advanceUoaSessionBinding,
      })
    } catch (error) {
      rotationError = error
    }
    assert.ok(rotationError instanceof UoaSessionRefreshError, String(rotationError))
    assert.equal(rotationError.definitive, false)

    const previous = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(issued.rawToken) },
    })
    assert.equal(previous.revokedAt, null)
    assert.equal(previous.replacedById, null)
    assert.equal(await prisma.refreshToken.count({ where: {
      familyId: issuedRow.familyId, revokedAt: null, replacedById: null,
    } }), 1)
    const credential = await prisma.uoaSessionCredential.findUniqueOrThrow({ where: { familyId: issuedRow.familyId } })
    assert.equal(credential.refreshTokenHash, hashRefreshToken(upstreamPredecessor))

    const app = Fastify({ logger: false })
    app.post('/refresh', async (_request, reply) => {
      await replyToRefreshError(reply, rotationError, {
        config: loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } }),
        prisma,
        rawToken: issued.rawToken,
      })
      return reply
    })
    try {
      const response = await app.inject({ method: 'POST', url: '/refresh' })
      assert.equal(response.statusCode, 503)
      assert.equal(response.json().error.code, 'SSO_REFRESH_UNAVAILABLE')
      assert.equal(response.headers['set-cookie'], undefined, 'a retryable receipt expiry does not clear the refresh cookie')
      assert.equal((await prisma.refreshToken.findUniqueOrThrow({
        where: { tokenHash: hashRefreshToken(issued.rawToken) },
      })).revokedAt, null)
    } finally {
      await app.close()
    }

    const recovery = await consumeRefreshToken(prisma, {
      authSecret: AUTH_SECRET,
      encryption: AUTH_SECRET,
      rawToken: issued.rawToken,
      ttlSeconds: 3_600,
      refreshUoaSession: async (input) => {
        assert.equal(input.refreshToken, upstreamPredecessor)
        return {
          accessToken: 'recovered-access-token',
          identity: input.expectedIdentity,
          refreshToken: upstreamSuccessor,
          refreshTokenExpiresAt: new Date(Date.now() + DAY_MS),
          team: {
            activeOrgId: uoaPrincipal.externalOrgId,
            activeTeamId: uoaPrincipal.externalTeamId,
            orgId: uoaPrincipal.externalOrgId,
            orgRole: 'member',
            teamIds: [uoaPrincipal.externalTeamId],
            teamRoles: { [uoaPrincipal.externalTeamId]: 'member' },
          },
        }
      },
      prepareUoaSessionBinding: async (input) => prepareUoaLocalSessionBindingRoster(prisma, {
        identity: input.nextIdentity,
        previousIdentity: input.previousIdentity,
        userId: input.userId,
      }, rosterDeps),
      advanceUoaSessionBinding: callbacks.advanceUoaSessionBinding,
    })
    assert.equal(recovery.ok, true, 'the same raw token can retry with a fresh roster')
    if (!recovery.ok) return
    assert.notEqual(recovery.rawToken, issued.rawToken)
    const replay = await consumeRefreshToken(prisma, {
      authSecret: AUTH_SECRET,
      encryption: AUTH_SECRET,
      rawToken: issued.rawToken,
      ttlSeconds: 3_600,
      refreshUoaSession: async () => {
        throw new Error('the deterministic retry should replay the committed successor')
      },
      advanceUoaSessionBinding: callbacks.advanceUoaSessionBinding,
    })
    assert.equal(replay.ok, true)
    if (!replay.ok) return
    assert.equal(replay.replayed, true)
    assert.equal(replay.rawToken, recovery.rawToken)
    assert.equal(await prisma.refreshToken.count({ where: {
      familyId: issuedRow.familyId, revokedAt: null, replacedById: null,
    } }), 1)
    const finalCredential = await prisma.uoaSessionCredential.findUniqueOrThrow({
      where: { familyId: issuedRow.familyId },
    })
    assert.equal(finalCredential.refreshTokenHash, hashRefreshToken(upstreamSuccessor))
  } finally {
    for (const [key, value] of Object.entries(previousEnv)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  })
})
