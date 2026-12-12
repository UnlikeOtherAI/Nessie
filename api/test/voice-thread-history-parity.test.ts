import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { requireVoiceThreadReadAccess } from '../src/services/voice/voice-record-access.js'
import { runVoiceToolCall } from '../src/services/voice/voice-tools.js'
import { registerVoiceConversationRoutes } from '../src/routes/voice-conversation.js'
import Fastify from 'fastify'
import { registerThreadRoutes } from '../src/routes/threads.js'
import { actorContextFor, seed, teardown } from './fixtures/voice-conversation-seed.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the member feed and the in-call assistant reply endpoint disclose the same message before and after its basis changes', async t => {
  const fixture = await seed('interactive-paired-history')
  const { prisma, organizationId, threadId, sessionId } = fixture
  const actor = actorContextFor(fixture)
  const app = Fastify()
  try {
    const deps = { prisma, requireActorContext: () => actor, requireUserActor: () => true,
      personDisplays: { resolve: async () => [] }, allowedCorsOrigins: [], config: { mode: 'selfHosted' } } as never
    registerThreadRoutes(app, deps)
    registerVoiceConversationRoutes(app, deps, { config: { voiceCredential: true } })
    const anchor = await prisma.message.create({ data: { threadId, userId: fixture.userId, role: 'user',
      content: 'Synthetic handoff anchor', createdAt: new Date(Date.now() - 10_000) } })
    const content = 'Synthetic private decision ' + randomUUID()
    const message = await prisma.message.create({ data: { threadId, agentId: fixture.agentId, role: 'assistant', content } })
    const key = { entry: '18.07', transport: 'http-voice-handoff', principalMode: 'voice-session-owner',
      operation: 'read-entitled-assistant-replies-during-call', stage: 'retrieval', audience: 'assistant-conversation' }
    const build = process.env.NESSIE_PERMISSION_BUILD
    const deniedReader = randomUUID()
    const plan = { ...key, team: fixture.teamId, fixtureRevision: message.id, taskScope: threadId,
      principal: fixture.userId, target: message.id, sessionId, anchor: anchor.id,
      allow: { grantRevision: 'unrestricted', expectedDigest: createHash('sha256').update(content).digest('hex') },
      deny: { grantRevision: deniedReader, expectedResults: [] } }
    const observe = (record: unknown) => t.diagnostic(JSON.stringify(record))
    observe({ build, cases: [plan] })
    const replies = async (arm: string) => {
      const attempt = arm + '/voice-replies'
      const res = await app.inject({ method: 'GET', url: '/api/voice/sessions/' + sessionId + '/replies?after=' + anchor.id })
      observe({ attempt, build, operation: key.operation, target: message.id, status: res.statusCode, body: res.body })
      assert.equal(res.statusCode, 200, res.body)
      return res.json().data.replies.find((row: { messageId: string }) => row.messageId === message.id)
    }
    const feed = async (arm: string) => {
      const response = await app.inject({ method: 'GET', url: '/api/threads/' + threadId + '/messages' })
      observe({ attempt: arm + '/member-feed', build, operation: key.operation, target: message.id, status: response.statusCode, body: response.body })
      assert.equal(response.statusCode, 200, response.body)
      return response.json().data.find((row: { id: string }) => row.id === message.id)
    }
    assert.equal((await feed('allow')).content, content)
    assert.equal((await replies('allow')).text, content)
    await prisma.messageBasisScope.create({ data: { organizationId, messageId: message.id, scopeType: 'user', scopeId: deniedReader } })
    const hidden = await feed('deny')
    assert.equal(hidden.restricted, true)
    assert.equal(hidden.content, '')
    assert.ok(!(await replies('deny'))?.text)
  } finally {
    await app.close()
    await teardown(fixture)
  }
})

dbTest('a replayed native voice history call rechecks the message returned by the member feed', async t => {
  const f = await seed('voice-member-tool')
  const app = Fastify()
  try {
    const { prisma, organizationId, threadId, sessionId } = f
    const actor = actorContextFor(f)
    registerThreadRoutes(app, { prisma, requireActorContext: () => actor, config: { mode: 'selfHosted' },
      allowedCorsOrigins: [], personDisplays: { resolve: async () => [] } } as never)
    const session = await prisma.voiceSession.findUniqueOrThrow({ where: { id: sessionId } })
    const content = 'Synthetic approval ' + randomUUID()
    const message = await prisma.message.create({ data: { threadId, agentId: f.agentId, role: 'assistant', content } })
    const deniedReader = randomUUID()
    t.diagnostic(JSON.stringify({ build: process.env.NESSIE_PERMISSION_BUILD, cases: [{
      entry: '18.02', transport: 'native-tool-service', principalMode: 'voice-session-owner',
      operation: 'conversation_history', stage: 'read', audience: 'voice-session', inventoryMatch: false,
      actor: f.userId, team: f.teamId, target: message.id, sessionId, taskScope: threadId,
      allow: 'unrestricted', deny: deniedReader,
    }] }))
    const run = (name: string, args: Record<string, unknown>, providerCallId: string) =>
      runVoiceToolCall(prisma, { name, args, providerCallId, session, context: {
        actorContext: actor, session, prisma, ledgerIdentity: null,
      } })
    await run('tool_catalog', { action: 'load', operationIds: ['conversation_history'] }, 'load')
    for (const allow of [true, false]) {
      if (!allow) await prisma.messageBasisScope.create({ data: {
        organizationId, messageId: message.id, scopeType: 'user', scopeId: deniedReader,
      } })
      const response = await app.inject({ method: 'GET', url: '/api/threads/' + threadId + '/messages' })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().data.find((row: { id: string }) => row.id === message.id).content, allow ? content : '')
      await requireVoiceThreadReadAccess(prisma, actor, session)
      const answer = await run('conversation_history', { contains: content }, 'read')
      t.diagnostic(JSON.stringify({ arm: allow ? 'allow' : 'deny', target: message.id,
        principal: f.userId, sessionId, apiStatus: response.statusCode, apiBody: response.body, nativeTool: answer }))
      assert.equal(answer.replayed, !allow)
      assert.equal(answer.result.found, allow ? 1 : 0)
      assert.equal(JSON.stringify(answer.result).includes(content), allow)
      const sessionToolCalls = (await prisma.voiceSession.findUniqueOrThrow({
        where: { id: sessionId },
        select: { toolCalls: true },
      })).toolCalls
      assert.equal(Array.isArray(sessionToolCalls) ? sessionToolCalls.length : 0, 2)
    }
  } finally {
    await app.close()
    await teardown(f)
  }
})
