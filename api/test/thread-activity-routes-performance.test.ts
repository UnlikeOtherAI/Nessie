import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { issueSessionToken } from '../src/auth/session.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { createAuthSessionRevocationChecker, recordAuthSession } from '../src/services/auth-session-registry.js'
import { registerThreadActivityRoutes } from '../src/routes/thread-activity.js'
import { registerUnreadDirectMessageRoutes } from '../src/routes/unread-direct-messages.js'
import type { RouteDeps } from '../src/routes/types.js'
import { seedThreadActivityPerformance } from './support/thread-activity-performance-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('real signed-session HTTP admission bounds inbox reads to the selected team', async (t) => {
  const prisma = new PrismaClient()
  const fixture = await seedThreadActivityPerformance(prisma, { roots: 8, replies: 24 })
  const app = Fastify()
  t.after(async () => { await app.close(); await fixture.cleanup(); await prisma.$disconnect() })
  const secret = randomUUID()
  const claims = {
    sub: fixture.input.userId, org: fixture.input.organizationId,
    proj: fixture.channels[0]!.projectId!, team: fixture.input.teamId,
    roles: ['member'], providerId: 'local', providerType: 'local-bootstrap' as const, tv: 0,
  }
  const session = issueSessionToken(claims, secret, 60)
  await recordAuthSession(prisma, { sessionId: session.sessionId, userId: fixture.input.userId })
  await prisma.refreshToken.create({ data: {
    userId: fixture.input.userId, sessionId: session.sessionId, familyId: randomUUID(),
    tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
    providerId: 'local', providerType: 'local-bootstrap',
  } })
  const admission = createRequestAdmission({
    authSecret: secret, config: loadConfig(), getAuthorizationToken, prisma,
    isSessionRevokedById: createAuthSessionRevocationChecker(prisma),
  })
  app.addHook('preHandler', async (request, reply) => {
    if (!(await admission(request, reply))) return reply
    return undefined
  })
  // These route adapters only retrieve/check the context produced by the real
  // admission above. No fixture supplies or replaces an authenticated actor.
  const deps = {
    prisma,
    requireActorContext: (request: { actorContext?: unknown }) => request.actorContext ?? null,
    requireUserActor: (context: { actor: { actorType: string } }) => context.actor.actorType === 'user',
  } as unknown as RouteDeps
  registerThreadActivityRoutes(app, deps)
  registerUnreadDirectMessageRoutes(app, deps)
  const get = (url: string, token = session.token) => app.inject({ url,
    headers: { authorization: `Bearer ${token}` } })
  const response = await get('/api/threads/activity?limit=25')
  assert.equal(response.statusCode, 200, response.body)
  const body = response.json()
  assert.ok(body.data.items.length > 0)
  for (const row of body.data.items) {
    assert.ok(fixture.channels.slice(0, 2).some((channel) => channel.id === row.channelId))
    assert.ok(row.recentReplies.length <= 3)
    assert.ok(row.latestReply.content.length > 0)
    assert.equal(row.root.attachmentCount, 0)
  }
  for (const url of ['/api/threads/activity/summary', '/api/direct-messages/unread/summary']) {
    const summary = await get(url)
    assert.equal(summary.statusCode, 200, summary.body)
    assert.deepEqual(Object.keys(summary.json().data), ['unreadTotal'])
    assert.equal((await app.inject({ url })).statusCode, 401)
  }
  const switched = issueSessionToken({ ...claims, team: fixture.teams[1]!.id }, secret, 60, session.sessionId)
  const sibling = await get('/api/threads/activity?limit=25', switched.token)
  assert.equal(sibling.statusCode, 200, sibling.body)
  assert.equal(sibling.json().data.items.length, 2)
  assert.equal(sibling.json().data.items.every((row: { channelId: string }) =>
    fixture.channels.slice(2).some((channel) => channel.id === row.channelId)), true)
  const invalid = `${session.token.slice(0, -1)}${session.token.endsWith('x') ? 'y' : 'x'}`
  assert.equal((await get('/api/threads/activity/summary', invalid)).statusCode, 401)
  await prisma.user.update({ where: { id: fixture.input.userId }, data: { tokenVersion: 1 } })
  assert.equal((await get('/api/threads/activity/summary')).statusCode, 401)
})
