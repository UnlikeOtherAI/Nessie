import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { loadConfig } from '@nessie/config'
import { prepareUoaLocalSessionBindingRoster } from '../src/services/uoa-session-context.js'
import { createUoaRefreshCallbacks } from '../src/services/uoa-refresh-coordinator.js'
import { UoaSessionRefreshError } from '../src/services/uoa-session.js'
import { replyToRefreshError } from '../src/routes/auth-refresh.js'

import {
  consumeRefreshToken,
  hashRefreshToken,
  issueRefreshToken,
  revokeRefreshTokenByRaw,
} from '../src/services/refresh-token.js'
import {
  revokeUserRefreshFamilies,
  sweepExpiredUoaSessionCredentials,
} from '../src/services/refresh-session-management.js'
import { lockUserSessions } from '../src/services/user-session-lock.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const AUTH_SECRET = 'postgres-refresh-race-secret'
const DAY_MS = 24 * 60 * 60 * 1_000

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

const createPrincipal = async (prisma: PrismaClient) => {
  const organization = await prisma.organization.create({
    data: { name: `Refresh race ${randomUUID()}` },
  })
  const user = await prisma.user.create({
    data: {
      displayName: 'Refresh Race',
      email: `refresh-race-${randomUUID()}@example.com`,
      passwordHash: 'password-hash-v1',
      organizationMembers: {
        create: { organizationId: organization.id, role: 'owner' },
      },
    },
  })
  return { organizationId: organization.id, userId: user.id }
}

const createBoundPrincipal = async (prisma: PrismaClient) => {
  const externalOrgId = `uoa-org-${randomUUID()}`
  const externalTeamId = `uoa-team-${randomUUID()}`
  const subject = `uoa-sub-${randomUUID()}`
  const organization = await prisma.organization.create({
    data: { externalOrgId, name: null },
  })
  const anchor = await prisma.project.create({
    data: { name: null, organizationId: organization.id },
  })
  await prisma.team.create({
    data: {
      externalOrgId,
      externalTeamId,
      name: null,
      projectId: anchor.id,
    },
  })
  const user = await prisma.user.create({ data: { uoaSub: subject } })
  await prisma.organizationPrincipal.create({
    data: { organizationId: organization.id, userId: user.id, uoaSub: subject },
  })
  await prisma.productAccountLink.create({
    data: {
      activeOrgId: externalOrgId,
      activeTeamId: externalTeamId,
      externalAccountId: subject,
      lastVerifiedAt: new Date(),
      organizationId: organization.id,
      productSlug: 'nessie',
      status: 'linked',
      uoaSub: subject,
      uoaTokenVersion: 7,
      userId: user.id,
    },
  })
  return { externalOrgId, externalTeamId, organizationId: organization.id, subject, userId: user.id }
}

const issueUoaFamily = async (
  prisma: PrismaClient,
  principal: Awaited<ReturnType<typeof createBoundPrincipal>>,
  refreshToken = `uoa-${randomUUID()}`,
  refreshTokenExpiresAt = new Date(Date.now() + 30 * DAY_MS),
) => issueRefreshToken(prisma, {
  encryption: AUTH_SECRET,
  organizationId: principal.organizationId,
  providerId: 'uoa',
  providerType: 'uoa',
  sessionId: randomUUID(),
  ttlSeconds: 3_600,
  userId: principal.userId,
  uoaSession: {
    configUrl: 'https://api.example.com/api/auth/sso/config',
    identity: {
      organizationId: principal.externalOrgId,
      subject: principal.subject,
      teamId: principal.externalTeamId,
      tokenVersion: 7,
    },
    refreshToken,
    refreshTokenExpiresAt,
  },
})

const rotate = (
  prisma: PrismaClient,
  rawToken: string,
  wait?: Promise<void>,
  entered?: () => void,
  committing?: () => void,
) => consumeRefreshToken(prisma, {
  authSecret: AUTH_SECRET,
  // The binding advance runs inside the committing transaction, after it has
  // taken the family lock and claimed the presented token. It is therefore the
  // one moment a test can start a competing writer and know it will queue
  // behind this rotation rather than race it.
  advanceUoaSessionBinding: async () => { committing?.() },
  rawToken,
  ttlSeconds: 3_600,
  refreshUoaSession: async (input) => {
    entered?.()
    await wait
    return {
      identity: input.expectedIdentity,
      refreshToken: `${input.refreshToken}.next`,
      refreshTokenExpiresAt: new Date(Date.now() + 30 * DAY_MS),
    }
  },
})

runDatabaseTest('PostgreSQL refresh-family and user locks close cross-replica races', async (t) => {
  const prisma = new PrismaClient()
  const principal = await createPrincipal(prisma)
  const uoaPrincipal = await createBoundPrincipal(prisma)
  t.after(async () => {
    await prisma.user.delete({ where: { id: principal.userId } }).catch(() => undefined)
    await prisma.organization.delete({
      where: { id: principal.organizationId },
    }).catch(() => undefined)
    await prisma.user.delete({ where: { id: uoaPrincipal.userId } }).catch(() => undefined)
    await prisma.organization.delete({ where: { id: uoaPrincipal.organizationId } }).catch(() => undefined)
    await prisma.$disconnect()
  })

  await t.test('bound issuance uses the stable subject and linked epoch without local membership projections', async () => {
    assert.equal(await prisma.organizationMember.count({
      where: { organizationId: uoaPrincipal.organizationId, userId: uoaPrincipal.userId },
    }), 0)
    const linkKey = { organizationId_userId_productSlug: {
      organizationId: uoaPrincipal.organizationId, userId: uoaPrincipal.userId, productSlug: 'nessie',
    } }
    // Active team columns are last-seen metadata; the session uses its verified
    // external tuple plus the stable local team binding instead.
    await prisma.productAccountLink.update({
      where: linkKey,
      data: { activeOrgId: null, activeTeamId: null },
    })
    const issued = await issueUoaFamily(prisma, uoaPrincipal)
    const stored = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(issued.rawToken) },
    })
    assert.equal(stored.providerType, 'uoa')
    assert.equal(await prisma.uoaSessionCredential.count({ where: { familyId: stored.familyId } }), 1)

    await prisma.productAccountLink.update({ where: linkKey, data: { status: 'revoked' } })
    await assert.rejects(issueUoaFamily(prisma, uoaPrincipal), /authenticated user state changed/)
    await prisma.productAccountLink.update({
      where: linkKey,
      data: { status: 'linked', uoaTokenVersion: 8 },
    })
    await assert.rejects(issueUoaFamily(prisma, uoaPrincipal), /authenticated user state changed/)
    await prisma.productAccountLink.update({
      where: linkKey,
      data: { uoaTokenVersion: 7 },
    })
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
    assert.ok(rotationError instanceof UoaSessionRefreshError)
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

  await t.test('current rotation and ancestor replay return one exact successor', async () => {
    const first = await issueUoaFamily(prisma, uoaPrincipal)
    const second = await rotate(prisma, first.rawToken)
    assert.equal(second.ok, true)
    if (!second.ok) return

    const gate = deferred()
    const entered = deferred()
    const currentPromise = rotate(
      prisma,
      second.rawToken,
      gate.promise,
      entered.resolve,
    )
    await entered.promise
    const ancestorPromise = rotate(prisma, first.rawToken)
    gate.resolve()
    const [current, ancestor] = await Promise.all([currentPromise, ancestorPromise])
    assert.equal(current.ok, true)
    assert.equal(ancestor.ok, true)
    if (!current.ok || !ancestor.ok) return
    assert.equal(current.rawToken, ancestor.rawToken)

    const familyId = current.familyId
    assert.equal(await prisma.refreshToken.count({
      where: { familyId, revokedAt: null },
    }), 1)
    assert.equal(await prisma.uoaSessionCredential.count({
      where: { familyId },
    }), 1)
  })

  await t.test('upstream renewal does not hold the only database connection', async () => {
    const databaseUrl = new URL(process.env.DATABASE_URL!)
    databaseUrl.searchParams.set('connection_limit', '1')
    const singleConnectionPrisma = new PrismaClient({
      datasources: { db: { url: databaseUrl.toString() } },
    })
    t.after(() => singleConnectionPrisma.$disconnect())
    const issued = await issueUoaFamily(singleConnectionPrisma, uoaPrincipal)
    const gate = deferred()
    const entered = deferred()
    const rotation = rotate(
      singleConnectionPrisma,
      issued.rawToken,
      gate.promise,
      entered.resolve,
    )
    await entered.promise

    const unrelatedQuery = singleConnectionPrisma.user.count()
    const availability = await Promise.race([
      unrelatedQuery.then(() => 'available' as const),
      new Promise<'blocked'>((resolve) => setTimeout(() => resolve('blocked'), 1_000)),
    ])
    gate.resolve()
    const result = await rotation
    await unrelatedQuery

    assert.equal(availability, 'available')
    assert.equal(result.ok, true)
  })

  await t.test('logout waiting on rotation revokes its resulting successor', async () => {
    const issued = await issueUoaFamily(prisma, uoaPrincipal)
    const gate = deferred()
    const entered = deferred()
    // Upstream renewal deliberately holds no lock, so a logout started while it
    // is in flight may legitimately win and leave the rotation nothing to
    // rotate. The interleaving under test here is the other one: the logout is
    // started from inside the committing transaction, so it can only revoke a
    // successor this rotation has already created.
    let logout: Promise<{ userId: string } | null> = Promise.resolve(null)
    const rotation = rotate(
      prisma,
      issued.rawToken,
      gate.promise,
      entered.resolve,
      () => { logout = revokeRefreshTokenByRaw(prisma, issued.rawToken) },
    )
    await entered.promise
    gate.resolve()
    const result = await rotation
    await logout
    assert.equal(result.ok, true)
    if (!result.ok) return
    assert.equal(await prisma.refreshToken.count({
      where: { familyId: result.familyId, revokedAt: null },
    }), 0)
    assert.equal(await prisma.uoaSessionCredential.count({
      where: { familyId: result.familyId },
    }), 0)
  })

  await t.test('password update wins before stale verified issuance', async () => {
    const locked = deferred()
    const release = deferred()
    const passwordChange = prisma.$transaction(async (tx) => {
      await lockUserSessions(tx, principal.userId)
      locked.resolve()
      await release.promise
      await tx.user.update({
        where: { id: principal.userId },
        data: { passwordHash: 'password-hash-v2' },
      })
      await revokeUserRefreshFamilies(tx, { userId: principal.userId })
    })
    await locked.promise
    const issuance = issueRefreshToken(prisma, {
      expectedPasswordHash: 'password-hash-v1',
      organizationId: principal.organizationId,
      providerId: 'local',
      providerType: 'local',
      sessionId: randomUUID(),
      ttlSeconds: 3_600,
      userId: principal.userId,
    })
    release.resolve()
    await passwordChange
    await assert.rejects(issuance, /authenticated user state changed/)
  })

  await t.test('deactivation wins before an in-flight session issuance', async () => {
    const locked = deferred()
    const release = deferred()
    const deactivation = prisma.$transaction(async (tx) => {
      await lockUserSessions(tx, principal.userId)
      locked.resolve()
      await release.promise
      await tx.organizationMember.update({
        where: {
          organizationId_userId: {
            organizationId: principal.organizationId,
            userId: principal.userId,
          },
        },
        data: { deactivatedAt: new Date() },
      })
      await revokeUserRefreshFamilies(tx, { userId: principal.userId })
    })
    await locked.promise
    const issuance = issueRefreshToken(prisma, {
      organizationId: principal.organizationId,
      providerId: 'local',
      providerType: 'local',
      sessionId: randomUUID(),
      ttlSeconds: 3_600,
      userId: principal.userId,
    })
    release.resolve()
    await deactivation
    await assert.rejects(issuance, /authenticated user state changed/)
    await prisma.organizationMember.update({
      where: {
        organizationId_userId: {
          organizationId: principal.organizationId,
          userId: principal.userId,
        },
      },
      data: { deactivatedAt: null },
    })
  })

  await t.test('bounded expiry sweep erases encrypted state and retains history', async () => {
    const expiredAt = new Date(Date.now() - 1_000)
    const issued = await issueUoaFamily(
      prisma,
      uoaPrincipal,
      `expired-${randomUUID()}`,
      expiredAt,
    )
    const row = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(issued.rawToken) },
    })
    assert.ok((await sweepExpiredUoaSessionCredentials(prisma)) >= 1)
    assert.equal(await prisma.uoaSessionCredential.count({
      where: { familyId: row.familyId },
    }), 0)
    assert.equal(await prisma.refreshToken.count({
      where: { familyId: row.familyId },
    }), 1)
    assert.equal(await prisma.refreshToken.count({
      where: { familyId: row.familyId, revokedAt: null },
    }), 0)
  })
})
