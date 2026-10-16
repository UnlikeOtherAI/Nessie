import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, verify } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { Prisma, PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { applyReplyBookkeeping, type PinnedFetch } from '@nessie/runtime'
import { ThreadMessageRecordSchema } from '@nessie/schemas'
import { issueSessionToken } from '../src/auth/session.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerThreadReplyRoutes } from '../src/routes/thread-replies.js'
import { createAuthSessionRevocationChecker, recordAuthSession } from '../src/services/auth-session-registry.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { RateLimiter } from '../src/services/rate-limit.js'
import { listThreadMessages, readThreadMessageForViewer } from '../src/services/message-read-model.js'
import { seedThreadActivityPerformance } from './support/thread-activity-performance-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('one-message roots use the exact history unread predicate and skip empty aggregate work', async (t) => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  const f = await seedThreadActivityPerformance(prisma, { roots: 8, replies: 24 })
  t.after(async () => { await f.cleanup(); await prisma.$disconnect() })
  const sql: string[] = []
  let finishMarker: (() => void) | undefined
  prisma.$on('query', (event) => {
    if (event.query.includes('AS incremental_message_log_marker')) finishMarker?.()
    else sql.push(event.query)
  })
  const drain = async () => {
    let timer: NodeJS.Timeout | undefined
    const logged = new Promise<void>((resolve, reject) => {
      finishMarker = resolve
      timer = setTimeout(() => reject(new Error('Incremental message query log did not drain')), 10_000)
    })
    try { await prisma.$queryRaw(Prisma.sql`SELECT 1 AS incremental_message_log_marker`); await logged }
    finally { clearTimeout(timer); finishMarker = undefined }
  }
  const threadId = f.threads[0]!.id
  const viewer = { ...f.input, channelId: f.channels[0]!.id }
  // The inbox scale fixture deliberately computes its own rich aggregates.
  // Ordinary history instead needs the real writer's materialized root badge.
  const replies = await prisma.message.findMany({ where: { rootMessageId: { in: [f.rootIds[0]!, f.rootIds[4]!] } } })
  for (const reply of replies) await applyReplyBookkeeping(prisma, {
    rootMessageId: reply.rootMessageId!, replyCreatedAt: reply.createdAt, authorId: reply.userId,
  })
  const history = () => listThreadMessages(prisma, threadId, {
    organizationId: viewer.organizationId, teamId: viewer.teamId, viewerUserId: viewer.userId,
  })
  const compareRoot = async (rootId: string) => {
    const expected = (await history()).data.find((row) => row.id === rootId)!
    const one = await readThreadMessageForViewer(prisma, { threadId, messageId: rootId, viewer })
    assert.ok(one)
    const record = ThreadMessageRecordSchema.parse(one.message)
    for (const field of ['replyCount', 'lastReplyAt', 'unreadReplyCount', 'restricted', 'deletedAt'] as const) {
      assert.equal(record[field], expected[field], field)
    }
    assert.equal(one.viewerFollowing, true)
    return record
  }
  const rootId = f.rootIds[4]!
  assert.ok((await compareRoot(rootId)).unreadReplyCount! > 0, 'the equivalence is not an all-zero fixture')
  const reply = await prisma.message.findFirstOrThrow({ where: {
    threadId, rootMessageId: rootId, role: 'user', deletedAt: null,
  }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
  await prisma.messageConversationReadState.create({ data: {
    rootMessageId: rootId, userId: viewer.userId, lastReadMessageId: reply.id, lastReadAt: reply.createdAt,
  } })
  await compareRoot(rootId)
  await prisma.message.update({ where: { id: reply.id }, data: { deletedAt: new Date(), content: '' } })
  await compareRoot(rootId)
  const restricted = await compareRoot(f.rootIds[0]!)
  assert.equal(restricted.restricted, true)
  assert.equal(restricted.content, '')
  assert.deepEqual(restricted.reactions, [])
  assert.equal(restricted.metadata, undefined)
  await drain()
  sql.length = 0
  await readThreadMessageForViewer(prisma, { threadId, messageId: rootId, viewer })
  await drain()
  assert.equal(sql.filter((query) => query.includes('COUNT(m.id)') && query.includes('root_message_id')).length, 1,
    'a populated root uses one real unread-reply aggregate, validating the measurement predicate')
  const empty = await prisma.message.create({ data: { threadId, role: 'user', userId: viewer.userId, content: 'No replies' } })
  for (const messageId of [empty.id, randomUUID()]) {
    await drain()
    sql.length = 0
    const one = await readThreadMessageForViewer(prisma, { threadId, messageId, viewer })
    await drain()
    assert.equal(one?.message.unreadReplyCount ?? null, messageId === empty.id ? 0 : null)
    assert.equal(sql.filter((query) => query.includes('COUNT(m.id)') && query.includes('root_message_id')).length, 0,
      'an empty or missing root needs no unread-reply aggregate')
  }
  const foreign = await readThreadMessageForViewer(prisma, { threadId, messageId: f.rootIds.at(-1)!, viewer })
  assert.equal(foreign, null, 'an id from another thread cannot enter this read')
})

databaseTest('signed HTTP single-message reads share fresh UOA admission and refuse revoked, orphan and foreign-team ids', async (t) => {
  const prisma = new PrismaClient()
  const f = await seedThreadActivityPerformance(prisma, { roots: 8, replies: 2 })
  const app = Fastify()
  t.after(async () => { await app.close(); await f.cleanup(); await prisma.$disconnect() })
  const identity = { organizationId: `perf08-${randomUUID()}`, subject: `perf08-reader-${randomUUID()}`,
    teamId: `perf08-team-${randomUUID()}`, tokenVersion: 1 }
  const otherTeam = `perf08-team-${randomUUID()}`
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const env = { UOA_BASE_URL: 'https://uoa.test', UOA_DOMAIN: 'nessie.test',
    UOA_CONFIG_URL: 'https://nessie.test/config', UOA_CONFIG_JWT_KID: 'perf08',
    UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()).toString('base64'),
    UOA_CLIENT_SECRET: 'synthetic-perf08', UOA_JWKS_URL: 'https://nessie.test/jwks',
    UOA_REDIRECT_URL: 'https://nessie.test/callback' }
  const previous = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]))
  Object.assign(process.env, env)
  t.after(() => { for (const [key, value] of Object.entries(previous)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  } })
  await prisma.organization.update({ where: { id: f.input.organizationId },
    data: { externalOrgId: identity.organizationId } })
  for (const [index, team] of f.teams.entries()) await prisma.team.update({ where: { id: team.id }, data: {
    externalOrgId: identity.organizationId, externalTeamId: index === 0 ? identity.teamId : otherTeam,
  } })
  await prisma.productAccountLink.create({ data: { organizationId: f.input.organizationId, userId: f.input.userId,
    productSlug: 'nessie', status: 'linked', uoaSub: identity.subject, uoaTokenVersion: identity.tokenVersion,
    activeOrgId: identity.organizationId, activeTeamId: identity.teamId,
  } })
  let status = 200
  let selectedTeamHeld = true
  let calls = 0
  const transport = { resolveHost: async () => ['93.184.216.34'], fetchImpl: (async (url, init) => {
    calls += 1
    assert.equal(new URL(url).pathname, '/org/me')
    const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')!
    const [header, payload, signature] = assertion.split('.')
    assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), pair.publicKey,
      Buffer.from(signature!, 'base64url')), true)
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString())
    assert.equal(claims.sub, identity.subject)
    assert.equal(claims.tv, identity.tokenVersion)
    return new Response(JSON.stringify(status === 200 ? { org: { org_id: identity.organizationId,
      org_role: 'member', teams: [otherTeam, ...(selectedTeamHeld ? [identity.teamId] : [])], team_directory: [],
    } } : { code: 'ACCESS_DENIED' }), { status })
  }) as PinnedFetch }
  const secret = randomUUID()
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  const claims = { sub: f.input.userId, org: f.input.organizationId, proj: f.channels[0]!.projectId!,
    team: f.input.teamId, roles: ['owner'], providerId: 'uoa', providerType: 'uoa' as const, tv: 0,
    uoaIdentity: identity }
  const session = await issueSessionToken(claims, secret, 60)
  await recordAuthSession(prisma, { sessionId: session.sessionId, userId: f.input.userId })
  await prisma.refreshToken.create({ data: { userId: f.input.userId, sessionId: session.sessionId,
    familyId: randomUUID(), tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
    providerId: 'uoa', providerType: 'uoa',
  } })
  const admission = createRequestAdmission({ authSecret: secret, config, prisma, getAuthorizationToken,
    isSessionRevokedById: createAuthSessionRevocationChecker(prisma), uoaDirectoryRefreshDeps: transport,
    authorizeUoaRequest: (organization, sessionIdentity, scope) =>
      authorizeUoaRequest(organization, sessionIdentity, { ...scope, ...transport }),
  })
  registerGlobalAuthHook(app, { config, prisma, authenticateRequest: admission,
    rateLimiter: new RateLimiter(prisma, undefined, 0) })
  registerThreadReplyRoutes(app, { prisma, uoaEntitlementsDeps: transport,
    requireActorContext: (request) => request.actorContext ?? null })
  const get = (threadId: string, messageId: string, token = session.token) => app.inject({
    url: `/api/threads/${threadId}/messages/${messageId}`, headers: { authorization: `Bearer ${token}` },
  })
  const threadId = f.threads[0]!.id
  const rootId = f.rootIds[2]!
  const before = calls
  const entitled = await get(threadId, rootId)
  assert.equal(entitled.statusCode, 200, entitled.body)
  assert.ok(ThreadMessageRecordSchema.parse(entitled.json().data.message).content.startsWith('Root 2 '))
  assert.equal(calls, before + 1, 'admission and this unrestricted read share one fresh signed proof')
  const restricted = await get(threadId, f.rootIds[0]!)
  assert.equal(restricted.statusCode, 200, restricted.body)
  assert.equal(restricted.json().data.message.restricted, true)
  assert.equal(restricted.json().data.message.content, '')
  assert.equal(calls, before + 2, 'the disclosure projection shares its admitted request proof too')
  assert.equal((await get(threadId, randomUUID())).statusCode, 404, 'missing parent is not a fabricated root')
  const temporary = await prisma.message.create({ data: { threadId, role: 'user', content: 'Retired root' } })
  await prisma.message.delete({ where: { id: temporary.id } })
  assert.equal((await get(threadId, temporary.id)).statusCode, 404)
  const foreignId = f.rootIds.at(-1)!
  assert.equal((await get(f.threads[2]!.id, foreignId)).statusCode, 404, 'token owner cannot cross selected teams')
  const switched = await issueSessionToken({ ...claims, team: f.teams[1]!.id,
    uoaIdentity: { ...identity, teamId: otherTeam } }, secret, 60, session.sessionId)
  assert.equal((await get(f.threads[2]!.id, foreignId, switched.token)).statusCode, 200)
  selectedTeamHeld = false
  const retired = await get(threadId, rootId)
  assert.equal(retired.statusCode, 404, retired.body)
  assert.equal(retired.body.includes('Root 2 '), false)
  selectedTeamHeld = true
  assert.equal((await get(threadId, rootId)).statusCode, 200)
  for (status of [403, 503]) {
    const beforeRefusal = calls
    const response = await get(threadId, rootId)
    assert.equal(response.statusCode, status, response.body)
    assert.equal(calls, beforeRefusal + 1)
    assert.equal(response.body.includes('Root 2 '), false)
  }
})
