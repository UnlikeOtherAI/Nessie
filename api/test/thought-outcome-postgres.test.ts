import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'

import type { ModelClient } from '@nessie/runtime'
import { PrismaClient, type Prisma } from '@prisma/client'
import Fastify from 'fastify'
import { Pool } from 'pg'

import { cleanLocalMemory, seedLocalMemory } from '../../packages/runtime/test/explicit-personal-thought-fixture.js'
import { issueSessionToken } from '../src/auth/session.js'
import { sendApiError } from '../src/lib/api.js'
import { registerThoughtRoutes } from '../src/routes/thoughts.js'
import type { RouteDeps } from '../src/routes/types.js'
import { isAuthSessionRevoked, recordAuthSession } from '../src/services/auth-session-registry.js'
import { issueRefreshToken } from '../src/services/refresh-token-issuance.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { createThoughtService } from '../src/services/thoughts.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('a signed-in member settles pending reasoning only on the thought visible to them', async (t) => {
  const prisma = new PrismaClient()
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  const app = Fastify()
  let fixture: Awaited<ReturnType<typeof seedLocalMemory>> | undefined
  t.after(async () => {
    await app.close()
    await pool.end()
    try {
      if (fixture) await cleanLocalMemory(prisma, fixture)
    } finally {
      await prisma.$disconnect()
    }
  })

  fixture = await seedLocalMemory(prisma)
  const { a, b, org, other, user } = fixture

  const authSecret = randomBytes(32).toString('hex')
  const ttlSeconds = 600
  const session = await issueSessionToken({
    sub: user.id, org: org.id, proj: a.projectId, team: a.id, roles: ['member'],
    tv: user.tokenVersion, providerId: 'local', providerType: 'local-bootstrap',
  }, authSecret, ttlSeconds)
  await recordAuthSession(prisma, { sessionId: session.sessionId, userId: user.id })
  await issueRefreshToken(prisma, {
    userId: user.id, organizationId: org.id, sessionId: session.sessionId,
    providerId: 'local', providerType: 'local-bootstrap', ttlSeconds,
  })

  const authenticate = createRequestAdmission({
    authSecret, prisma, getAuthorizationToken,
    isSessionRevokedById: id => isAuthSessionRevoked(prisma, id),
    humanAuthority: createLocalHumanAuthorityFixture(prisma).humanAuthority,
  })
  app.addHook('preHandler', async (request, reply) => { await authenticate(request, reply) })
  const modelClient = new Proxy({} as ModelClient, {
    get() { throw new Error('This fixture uses lexical memory search only') },
  })
  const lexicalConfig = { pool, lexicalOnly: true, modelClient }
  const deps: Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireUserActor' | 'thoughtService'> = {
    prisma,
    requireActorContext: (request, reply) => {
      if (request.actorContext) return request.actorContext
      sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
      return null
    },
    requireUserActor: (actor, reply): actor is typeof actor & { actor: { actorType: 'user' } } => {
      if (actor.actor.actorType === 'user') return true
      sendApiError(reply, 403, 'FORBIDDEN', 'User actor required')
      return false
    },
    thoughtService: createThoughtService({ pool, captureConfig: lexicalConfig, searchConfig: lexicalConfig }),
  }
  registerThoughtRoutes(app, deps as RouteDeps)

  const query = 'outcome' + randomUUID().replaceAll('-', '')
  const settledAt = new Date('2026-01-01T00:00:00Z')
  const createThought = async (ownerId: string) => {
    const thought = await prisma.thought.create({ data: {
      organizationId: org.id, teamId: a.id, projectId: a.projectId, content: query, contentHash: randomUUID(),
      ownerType: 'user', ownerId, userId: ownerId, audienceType: 'user', audienceId: ownerId, visibility: 'private',
    } })
    const entries: Pick<Prisma.ThoughtReasoningCreateManyInput,
      'reasoningType' | 'reasoning' | 'outcome' | 'outcomeNotes' | 'outcomeAt'>[] = [
      { reasoningType: 'decision', reasoning: 'First pending reasoning' },
      { reasoningType: 'evaluation', reasoning: 'Second pending reasoning' },
      { reasoningType: 'correction', reasoning: 'An earlier correction', outcome: 'partially',
        outcomeNotes: 'Previously settled in part', outcomeAt: settledAt },
      { reasoningType: 'validation', reasoning: 'An independent decision', outcome: 'failed',
        outcomeNotes: 'Previously settled', outcomeAt: settledAt },
    ]
    await prisma.thoughtReasoning.createMany({
      data: entries.map(row => ({ ...row, thoughtId: thought.id, organizationId: org.id,
        actorType: 'user', actorId: ownerId })),
    })
    return thought.id
  }

  const allowed = await createThought(user.id)
  const denied = await createThought(other.id)
  const rows = (thoughtId: string) => prisma.thoughtReasoning.findMany({
    where: { thoughtId }, orderBy: { reasoningType: 'asc' },
  })
  const audits = async (thoughtId: string) => {
    const row = await prisma.thought.findUnique({ where: { id: thoughtId }, select: { auditLogs: true } })
    const entries = Array.isArray(row?.auditLogs) ? (row.auditLogs as Array<Record<string, unknown>>) : []
    return entries.filter(entry => entry.action === 'outcome_recorded')
  }
  const originalAllowed = await rows(allowed)
  const originalDenied = await rows(denied)
  const deniedThought = await prisma.thought.findUniqueOrThrow({ where: { id: denied } })
  const headers = { authorization: 'Bearer ' + session.token }
  const outcome = { outcome: 'successful', outcomeNotes: 'Confirmed in the current audience' }
  const update = (id: string) => app.inject({ method: 'PUT', url: '/api/thoughts/' + id + '/outcome',
    headers, payload: outcome })

  const accepted = await update(allowed)
  assert.equal(accepted.statusCode, 200, accepted.body)
  assert.deepEqual(accepted.json().data, { ok: true })
  const declined = await update(denied)
  assert.equal(declined.statusCode, 404, declined.body)
  assert.equal(declined.json().error.code, 'THOUGHT_NOT_FOUND')

  const updated = await rows(allowed)
  assert.equal(updated.length, 4)
  assert.deepEqual(updated.filter(row => row.outcome !== outcome.outcome),
    originalAllowed.filter(row => row.outcome !== 'pending'))
  const newlySettled = updated.filter(row => row.outcome === outcome.outcome)
  assert.equal(newlySettled.length, 2)
  const pendingIds = originalAllowed.filter(row => row.outcome === 'pending').map(row => row.id)
  assert.deepEqual(newlySettled.map(row => row.id), pendingIds)
  for (const row of newlySettled) {
    assert.equal(row.outcomeNotes, outcome.outcomeNotes)
    assert.ok(row.outcomeAt)
  }
  const allowedAudit = await audits(allowed)
  assert.equal(allowedAudit.length, 1)
  assert.equal(allowedAudit[0]?.actorType, 'user')
  assert.equal(allowedAudit[0]?.actorId, user.id)
  assert.deepEqual(allowedAudit[0]?.diff, { ...outcome, reasoningsUpdated: 2 })
  assert.deepEqual(await rows(denied), originalDenied)
  assert.deepEqual(await audits(denied), [])

  const read = await app.inject({ method: 'POST', url: '/api/thoughts/search', headers,
    payload: { query, mode: 'lexical', threshold: 0, includeReasoning: true } })
  assert.equal(read.statusCode, 200, read.body)
  const results = read.json().data as {
    id: string
    reasoning: { reasoningType: string; outcome: string; outcomeNotes: string | null }[]
  }[]
  assert.deepEqual(results.map(result => result.id), [allowed])
  assert.deepEqual(results[0]?.reasoning.map(({ reasoningType, outcome, outcomeNotes }) =>
    [reasoningType, outcome, outcomeNotes]).sort(), [
    ['correction', 'partially', 'Previously settled in part'],
    ['decision', outcome.outcome, outcome.outcomeNotes],
    ['evaluation', outcome.outcome, outcome.outcomeNotes],
    ['validation', 'failed', 'Previously settled'],
  ])
  assert.deepEqual(await prisma.thought.findUniqueOrThrow({ where: { id: denied } }), deniedThought)

  await t.test('signed lexical search returns only the selected team’s organisation memory', async () => {
    const marker = 'orgmemory' + randomUUID().replaceAll('-', '')
    const save = (team: typeof a) => prisma.thought.create({ data: {
      organizationId: org.id, teamId: team.id, projectId: team.projectId, content: marker, contentHash: randomUUID(),
      ownerType: 'user', ownerId: user.id, userId: user.id,
      audienceType: 'organization', audienceId: org.id, visibility: 'organization',
    } })
    const visible = await save(a)
    await save(b)
    const response = await app.inject({ method: 'POST', url: '/api/thoughts/search', headers,
      payload: { query: marker, mode: 'lexical', threshold: 0 } })
    assert.equal(response.statusCode, 200, response.body)
    assert.deepEqual(response.json().data.map((row: { id: string }) => row.id), [visible.id])
  })
})
