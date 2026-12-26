import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify, { type FastifyReply, type FastifyRequest } from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createRefreshCookieIssuer } from '../src/routes/auth.js'
import { registerAuthRefreshRoute } from '../src/routes/auth-refresh.js'
import { consumeRefreshToken, hashRefreshToken, issueRefreshToken } from '../src/services/refresh-token.js'
import { hasActiveUserSession } from '../src/services/refresh-session-management.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('frame sessions have no cookie, expire, and leave the host signed in on disposal', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const hostSession = randomUUID()
  const frameSession = randomUUID()
  const origin = 'https://app.nessie.test'
  const app = Fastify()
  const deps = { prisma, authSecret: 'frame-test-secret', encryptionKeyRing: 'frame-test-secret',
    siteAgentFrameOrigin: origin, allowedCorsOrigins: new Set([origin]), teamHostBaseDomain: null,
    parseHeaderValue: (value: string | undefined) => value,
    rateLimiter: { guard: async () => ({ allowed: true }) },
    config: { mode: 'local', auth: { refreshTokenTtlSeconds: 86400 }, api: { rateLimit: {
      refreshIp: { max: 100, windowMs: 60000 }, refreshAccount: { max: 100, windowMs: 60000 },
    } } },
  } as unknown as RouteDeps
  try {
    await prisma.organization.create({ data: { id: organizationId, name: `frame-${randomUUID()}` } })
    await prisma.user.create({ data: { id: userId, email: `${randomUUID()}@test.local`, displayName: 'Frame fixture',
      organizationMembers: { create: { organizationId, role: 'owner' } } } })
    await issueRefreshToken(prisma, { userId: userId, organizationId: organizationId, sessionId: hostSession,
      providerId: 'local', providerType: 'local', ttlSeconds: 86400 })
    let cookieWrites = 0
    const request = { headers: {} } as FastifyRequest
    const reply = { setCookie: () => { cookieWrites += 1 } } as unknown as FastifyReply
    const result = await createRefreshCookieIssuer(deps)(request, reply, {
      frameSession: true, userId: userId, organizationId: organizationId, sessionId: frameSession,
      providerId: 'local', providerType: 'local',
    })
    assert.ok(result, 'Expected a cookie-free frame handle')
    assert.ok(result.frameRefreshToken)
    assert.equal(cookieWrites, 0)
    const frame = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(result.frameRefreshToken) },
    })
    assert.equal(frame.frameSession, true)
    assert.ok(frame.expiresAt.getTime() <= Date.now() + 1800000)
    const rotated = await consumeRefreshToken(prisma, { authSecret: deps.authSecret,
      rawToken: result.frameRefreshToken, expectFrameSession: true, ttlSeconds: 1800 })
    assert.equal(rotated.ok, true)
    if (!rotated.ok) throw new Error('Expected successful frame rotation')
    assert.notEqual(rotated.rawToken, result.frameRefreshToken)
    const recovered = await consumeRefreshToken(prisma, { authSecret: deps.authSecret,
      rawToken: result.frameRefreshToken, expectFrameSession: true, ttlSeconds: 1800 })
    assert.equal(recovered.ok, true)
    if (!recovered.ok) throw new Error('Expected lost-response replay recovery')
    assert.equal(recovered.rawToken, rotated.rawToken)
    assert.equal(recovered.replayed, true)
    assert.equal(await hasActiveUserSession(prisma, userId, hostSession), true)
    registerAuthRefreshRoute(app, deps, { frame: true })
    const invalid = await app.inject({ method: 'POST', url: '/api/auth/site-agent/refresh',
      headers: { origin }, payload: { frameRefreshToken: 'x'.repeat(43) } })
    assert.equal(invalid.statusCode, 401, invalid.body)
    assert.equal(invalid.headers['set-cookie'], undefined)
    const end = await app.inject({ method: 'POST', url: '/api/auth/site-agent/end', headers: { origin },
      payload: { frameRefreshToken: rotated.rawToken } })
    assert.equal(end.statusCode, 200, end.body)
    assert.equal(end.headers['set-cookie'], undefined)
    assert.equal(await hasActiveUserSession(prisma, userId, frameSession), false)
    assert.equal(await hasActiveUserSession(prisma, userId, hostSession), true)
    // A frame token presented as a cookie session is rejected and its family is revoked.
    const secondFrame = await createRefreshCookieIssuer(deps)(request, reply, {
      frameSession: true, userId, organizationId, sessionId: randomUUID(),
      providerId: 'local', providerType: 'local',
    })
    assert.ok(secondFrame?.frameRefreshToken)
    const wrongChannel = await consumeRefreshToken(prisma, {
      authSecret: deps.authSecret,
      rawToken: secondFrame.frameRefreshToken,
      expectFrameSession: false,
      ttlSeconds: 86400,
    })
    assert.equal(wrongChannel.ok, false)
  } finally {
    await app.close()
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.$disconnect()
  }
})
