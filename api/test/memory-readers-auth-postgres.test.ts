import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'

import { createUoaHumanAdmission, isAgentAccessibleToActor } from '@nessie/runtime'
import { AgentMemoryDetailSchema, AgentMemoryListSchema, SupervisedMemoryListSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver, writeMemberSupervision } from '@nessie/team-admin'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { Pool } from 'pg'

import { cleanLocalMemory, seedLocalMemory } from '../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { issueSessionToken } from '../src/auth/session.js'
import { sendApiError } from '../src/lib/api.js'
import { registerAgentMemoryRoutes } from '../src/routes/agent-memories.js'
import { registerMemberSupervisionRoutes } from '../src/routes/member-supervision.js'
import { isAuthSessionRevoked, recordAuthSession } from '../src/services/auth-session-registry.js'
import { issueRefreshToken } from '../src/services/refresh-token-issuance.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { cleanSupervision, seedSupervision } from './member-supervision-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const signedReaders = (prisma: PrismaClient) => {
  const app = Fastify()
  const authSecret = randomBytes(32).toString('hex')
  const humanAuthority = createUoaHumanAdmission(prisma, { uoaConfigured: false })
  const authenticate = createRequestAdmission({
    authSecret, prisma, humanAuthority, getAuthorizationToken,
    isSessionRevokedById: id => isAuthSessionRevoked(prisma, id),
  })
  app.addHook('preHandler', async (request, reply) => {
    if (await authenticate(request, reply)) request.authenticatedWith = 'session'
  })
  const requireActorContext: Parameters<typeof registerAgentMemoryRoutes>[1]['requireActorContext'] = (req, reply) => {
    if (req.actorContext) return req.actorContext
    sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
    return null
  }
  const signIn = async (userId: string, organizationId: string, teamId: string, projectId: string) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
    const ttlSeconds = 600
    const session = await issueSessionToken({
      sub: user.id, org: organizationId, team: teamId, proj: projectId, roles: ['member'],
      tv: user.tokenVersion, providerId: 'local', providerType: 'local-bootstrap',
    }, authSecret, ttlSeconds)
    await recordAuthSession(prisma, { sessionId: session.sessionId, userId })
    await issueRefreshToken(prisma, { userId, organizationId, sessionId: session.sessionId,
      providerId: 'local', providerType: 'local-bootstrap', ttlSeconds })
    return (url: string) => app.inject({ method: 'GET', url, headers: { authorization: 'Bearer ' + session.token } })
  }
  return { app, signIn, requireActorContext, humanAuthority }
}

const memoryEffects = (prisma: PrismaClient, ids: string[]) => Promise.all([
  prisma.thought.findMany({ where: { id: { in: ids } }, orderBy: { id: 'asc' },
    select: { id: true, accessCount: true, appliedCount: true, passedCount: true, failedCount: true,
      deletedAt: true, updatedAt: true, lastAccessedAt: true } }),
  prisma.thoughtRecall.count({ where: { thoughtId: { in: ids } } }),
  prisma.thoughtAuditLog.count({ where: { thoughtId: { in: ids } } }),
])

databaseTest('signed Memories list and inspect recheck an original separately from an independent save', async t => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  const { app, signIn, requireActorContext, humanAuthority } = signedReaders(prisma)
  let fixture: Awaited<ReturnType<typeof seedLocalMemory>> | undefined
  t.after(async () => {
    try {
      await app.close()
      await pool.end()
      if (fixture) await cleanLocalMemory(prisma, fixture)
    } finally { await prisma.$disconnect() }
  })
  fixture = await seedLocalMemory(prisma)
  const f = fixture
  registerAgentMemoryRoutes(app, {
    humanAuthority, requireActorContext, memories: { client: null, connection: null, pool, prisma },
    isAgentAccessibleToActor: (actor, agentId) => isAgentAccessibleToActor(prisma, actor, agentId),
  })
  const read = await signIn(f.user.id, f.org.id, f.a.id, f.a.projectId)
  const base = '/api/v1/agents/' + f.agent.id + '/memories'
  const preference = await f.save('Read the current report before giving advice.')
  const fact = await f.save('The meeting is at 15:00.')
  const source = await prisma.message.create({ data: { threadId: f.thread.id, role: 'user', userId: f.user.id,
    content: 'Save the separate audit procedure.' } })
  const run = await prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    triggerMessageId: source.id, status: 'completed' } })
  const procedure = await f.save('Inspect the report. Only approve it after checking the signed attachment.', {
    source_message_id: source.id, source_run_id: run.id,
  })
  for (const [thought, memoryType] of [[fact, 'semantic'], [procedure, 'procedural']] as const) {
    await prisma.thought.update({ where: { id: thought.id }, data: { ownerId: f.agent.id, ownerType: 'agent',
      audienceType: 'channel', audienceId: f.channel.id, userId: null, memoryCategory: 'fact', memoryType } })
  }
  const records = [preference, fact, procedure]
  const refs = records.map(row => 'local.' + row.id)
  const list = async () => {
    const response = await read(base + '?store=local')
    assert.equal(response.statusCode, 200, response.body)
    return AgentMemoryListSchema.parse(response.json().data).records.map(row => row.revisionId).sort()
  }
  const inspect = async (ref: string, exact: string, role: 'preference' | 'knowledge' | 'procedure') => {
    const response = await read(base + '/' + ref)
    assert.equal(response.statusCode, 200, response.body)
    const detail = AgentMemoryDetailSchema.parse(response.json().data)
    assert.equal(detail.revisionId, ref)
    assert.equal(detail.markdown, exact)
    assert.equal(detail.role, role)
  }
  const observe = () => memoryEffects(prisma, records.map(row => row.id))
  const before = await observe()
  const unsigned = await app.inject({ method: 'GET', url: base + '?store=local' })
  assert.equal(unsigned.statusCode, 401, unsigned.body)
  assert.deepEqual(await list(), [...refs].sort())
  await inspect('local.' + preference.id, preference.content, 'preference')
  await inspect('local.' + fact.id, fact.content, 'knowledge')
  await inspect('local.' + procedure.id, procedure.content, 'procedure')

  await prisma.message.update({ where: { id: f.message.id }, data: { deletedAt: new Date() } })
  assert.deepEqual(await list(), [refs[2]])
  const missing = await read(base + '/local.' + randomUUID())
  assert.equal(missing.statusCode, 404, missing.body)
  for (const ref of refs.slice(0, 2)) {
    const denied = await read(base + '/' + ref)
    assert.equal(denied.statusCode, 404, denied.body)
    assert.deepEqual(denied.json(), missing.json())
  }
  await inspect('local.' + procedure.id, procedure.content, 'procedure')
  assert.deepEqual(await observe(), before)
  t.diagnostic(JSON.stringify({ route: 'agent-memories', initial: refs, denied: refs.slice(0, 2),
    kept: 'local.' + procedure.id, revokedSource: f.message.id, independentSource: source.id, effects: 'unchanged' }))
})

databaseTest('signed supervisor Memories revocation leaves an independently supervised reader path', async t => {
  const prisma = new PrismaClient()
  const { app, signIn, requireActorContext } = signedReaders(prisma)
  let fixture: Awaited<ReturnType<typeof seedSupervision>> | undefined
  t.after(async () => {
    try {
      await app.close()
      if (fixture) await cleanSupervision(prisma, fixture)
    } finally { await prisma.$disconnect() }
  })
  fixture = await seedSupervision(prisma, randomUUID())
  const f = fixture
  registerMemberSupervisionRoutes(app, {
    prisma, requireActorContext, uoaAssuranceResolver: undefined, personDisplays: createLivePersonDisplayResolver(),
  })
  const team = await prisma.team.findUniqueOrThrow({ where: { id: f.teamOneId } })
  const asAdmin = await signIn(f.users.admin, f.organizationId, f.teamOneId, team.projectId)
  const asMember = await signIn(f.users.member, f.organizationId, f.teamOneId, team.projectId)
  const mark = (userId: string, supervised: boolean) => writeMemberSupervision(prisma, {
    organizationId: f.organizationId, teamId: f.teamOneId, userId, supervised,
    ageBand: supervised ? '8-9' : null, updatedByUserId: f.users.admin,
  })
  await mark(f.users.child, true)
  await mark(f.users.sibling, true)
  const own = await prisma.thought.findUniqueOrThrow({ where: { id: f.memoryIds.memory } })
  const independent = await prisma.thought.create({ data: {
    organizationId: f.organizationId, teamId: f.teamOneId, projectId: team.projectId,
    channelId: f.rooms.group.channelId, threadId: f.rooms.group.threadId, userId: f.users.sibling,
    ownerId: f.agentId, ownerType: 'agent', content: own.content, contentHash: randomUUID(),
  } })
  const url = (userId: string) => '/api/v1/identity/people/' + userId + '/supervision/memories'
  const allowed = async (userId: string, ids: string[]) => {
    const response = await asAdmin(url(userId))
    assert.equal(response.statusCode, 200, response.body)
    const data = SupervisedMemoryListSchema.parse(response.json().data)
    assert.deepEqual(data.items.map(item => item.id).sort(), ids.sort())
    assert.ok(data.items.every(item => item.source === 'nessie' && item.text === own.content))
    assert.equal(data.memoryService, 'not_configured')
  }
  const observe = () => memoryEffects(prisma, [own.id, independent.id, f.memoryIds.peopleOnly])
  const before = await observe()
  await allowed(f.users.child, [own.id, independent.id])
  const deniedRole = await asMember(url(f.users.child))
  assert.equal(deniedRole.statusCode, 403, deniedRole.body)
  await mark(f.users.child, false)
  const revoked = await asAdmin(url(f.users.child))
  assert.equal(revoked.statusCode, 403, revoked.body)
  assert.equal(revoked.json().error.code, 'MEMBER_NOT_SUPERVISED')
  await allowed(f.users.sibling, [independent.id])
  assert.deepEqual(await observe(), before)
  t.diagnostic(JSON.stringify({ route: 'supervised-memories', allowed: own.id, hidden: f.memoryIds.peopleOnly,
    retained: independent.id, deniedRole: deniedRole.statusCode, revoked: revoked.statusCode, effects: 'unchanged' }))
})
