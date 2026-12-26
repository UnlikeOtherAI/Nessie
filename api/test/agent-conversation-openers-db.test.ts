import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify, { type FastifyInstance } from 'fastify'
import { CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import {
  ensureSharedAgentDm, startAgentConversation, writeMemberAgentRules, writeMemberSupervision,
} from '@nessie/team-admin'
import { decideJobOf, runDecideJob } from '../../worker/test/db/connected-app-fixture.js'
import { registerAgentConversationRoutes } from '../src/routes/agent-conversations.js'
import type { RouteDeps } from '../src/routes/types.js'
import { ensurePersonalAssistantBootstrap } from '../src/services/personal-assistant.js'
import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'
import { actorContextFor, seedTeam } from './message-attachment-harness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

/** Each app admits its own caller. All of them share only the PostgreSQL rows. */
const fixture = async (t: test.TestContext) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  const { organizationId, teamId, projectId, senderId, channelId } = seed
  const apps: FastifyInstance[] = []
  t.after(async () => {
    await Promise.all(apps.map(app => app.close()))
    await prisma.queueJob.deleteMany({ where: { OR: [
      { payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: organizationId } },
      { payload: { path: ['organizationId'], equals: organizationId } },
    ] } })
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [senderId, seed.otherUserId] } } })
    await prisma.$disconnect()
  })
  await prisma.project.update({ where: { id: projectId }, data: { teamId } })
  await prisma.channel.update({ where: { id: channelId }, data: { visibility: 'private' } })
  const makeAgent = async () => {
    const agent = await prisma.agent.create({ data: {
      name: `Scout ${randomUUID().slice(0, 8)}`, organizationId, projectId, teamId, visibility: 'team',
    } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId } })
    return agent
  }
  const agent = await makeAgent()
  const addHome = () => ensureSharedAgentDm(prisma, {
    agentId: agent.id, agentName: agent.name, organizationId, projectId, teamId, userId: senderId,
  })
  const announcements: string[] = []
  const client = (options: {
    db?: PrismaClient; userId?: string; teamId?: string; projectId?: string; dropResponse?: boolean
  } = {}) => {
    const app = Fastify()
    apps.push(app)
    const authority = createLocalHumanAuthorityFixture(prisma)
    const requireActorContext = authority.install(app, () => actorContextFor({
      ...seed, teamId: options.teamId ?? teamId, projectId: options.projectId ?? projectId,
    }, options.userId ?? senderId))
    if (options.dropResponse) {
      app.addHook('onSend', async (_request, reply, payload) => {
        if (reply.statusCode === 201) throw new Error('Response lost after the send committed')
        return payload
      })
    }
    registerAgentConversationRoutes(app, {
      ...authority, prisma: options.db ?? prisma, requireActorContext, requireUserActor: () => true,
      messageMemoryCaptureConfig: null, buildChannelRealtimeScopes: () => [],
      realtimeHub: { publishWs: async (_scopes: unknown, frame: { event: string }) => {
        announcements.push(frame.event)
      } },
    } as unknown as RouteDeps)
    return (payload: Record<string, string>, agentId = agent.id) => app.inject({
      method: 'POST', url: `/api/v1/agents/${agentId}/conversations`, payload,
    })
  }
  const receipts = () => prisma.agentConversationStartReceipt.findMany({ where: { teamId } })
  const threads = () => prisma.thread.findMany({ where: { agentId: agent.id } })
  const messages = () => prisma.message.findMany({ where: { thread: { agentId: agent.id }, role: 'user' } })
  return { prisma, seed, agent, makeAgent, addHome, client, receipts, threads, messages, announcements }
}

const opener = () => ({ clientMessageId: randomUUID(), message: '  Připrav přehled\r\n  další řádek  \n' })

databaseTest('simultaneous opener POSTs return one exact message, with one wake and one run', async t => {
  const f = await fixture(t)
  const send = f.client()
  const retry = f.client()
  const body = { ...opener(), channelId: f.seed.channelId }
  const responses = await Promise.all([send(body), retry({ ...body, channelId: body.channelId.toUpperCase() })])
  assert.deepEqual(responses.map(r => r.statusCode).sort(), [200, 201], responses.map(r => r.body).join('\n'))
  const [thread, ...extra] = await f.threads()
  assert.ok(thread)
  assert.equal(extra.length, 0)
  const [message, ...more] = await f.messages()
  assert.ok(message)
  assert.equal(more.length, 0)
  assert.deepEqual([message.threadId, message.userId, message.clientMessageId, message.content],
    [thread.id, f.seed.senderId, body.clientMessageId, body.message])
  for (const response of responses) {
    const { conversation, message: posted, reused } = response.json().data
    assert.deepEqual([conversation.id, posted.id, posted.threadId, posted.content, reused],
      [thread.id, message.id, thread.id, body.message, false])
  }
  assert.deepEqual((await f.receipts()).map(r => [r.threadId, r.messageId]), [[thread.id, message.id]])
  assert.equal(f.announcements.filter(event => event === 'message.new').length, 1)
  const { payload } = await decideJobOf(f.prisma, message.id)
  assert.equal(payload.content, body.message)
  assert.equal(await f.prisma.queueJob.count({ where: { topic: 'orchestrate.decide',
    payload: { path: ['threadId'], equals: thread.id } } }), 1)
  await runDecideJob(f.prisma, payload)
  assert.deepEqual(await f.prisma.run.findMany({ where: { threadId: thread.id },
    select: { agentId: true, triggerMessageId: true } }), [{ agentId: f.agent.id, triggerMessageId: message.id }])
  assert.equal(await f.prisma.queueJob.count({ where: { topic: 'run.execute',
    payload: { path: ['threadId'], equals: thread.id } } }), 1)
})

databaseTest('a lost response replays the original room after the default changes and binds the submitted input', async t => {
  const f = await fixture(t)
  const body = { ...opener(), title: '  Notes  ' }
  const lost = await f.client({ dropResponse: true })(body)
  assert.equal(lost.statusCode, 500, lost.body)
  const [message] = await f.messages()
  assert.ok(message)
  const home = await f.addHome()
  const send = f.client()
  const bare = await send({})
  assert.equal(bare.statusCode, 201, bare.body)
  assert.equal(bare.json().data.conversation.channel.id, home)
  const retried = await send({ ...body, title: 'Notes' })
  assert.equal(retried.statusCode, 200, retried.body)
  const data = retried.json().data
  assert.deepEqual([data.conversation.id, data.conversation.channel.id, data.message.id, data.reused],
    [message.threadId, f.seed.channelId, message.id, false])
  for (const change of [{ channelId: f.seed.channelId }, { channelId: home }, { title: 'Other' },
    { message: body.message.trim() }, { message: body.message.replace('\r\n', '\n') }]) {
    const conflict = await send({ ...body, ...change })
    assert.equal(conflict.statusCode, 409, conflict.body)
    assert.equal(conflict.json().error.code, 'CLIENT_MESSAGE_ID_REUSED')
  }
  assert.equal((await f.threads()).length, 2, 'only the opener and the deliberate bare start')
  assert.equal((await f.messages()).length, 1)
  assert.equal((await f.receipts()).length, 1)
})

databaseTest('a failed message transaction resumes its reservation, which bare New chat cannot take', async t => {
  const f = await fixture(t)
  const db = f.prisma.$extends({ query: {
    async $executeRaw({ args, query }) {
      if (JSON.stringify(args).includes('orchestrate.decide')) throw new Error('Failed to enqueue wake')
      return query(args)
    },
  } }) as unknown as PrismaClient
  const body = opener()
  const failed = await f.client({ db })(body)
  assert.equal(failed.statusCode, 500, failed.body)
  const [receipt] = await f.receipts()
  assert.ok(receipt?.threadId)
  assert.equal((await f.messages()).length, 0)
  assert.equal(receipt.messageId, null)
  // Even an unnamed reservation must be excluded independently of the title rule.
  await f.prisma.thread.update({ where: { id: receipt.threadId }, data: { title: null } })
  const send = f.client()
  const bare = await send({ clientMessageId: body.clientMessageId })
  assert.equal(bare.statusCode, 201, bare.body)
  const empty = bare.json().data.conversation.id
  assert.notEqual(empty, receipt.threadId)
  const reused = await send({})
  assert.equal(reused.statusCode, 200, reused.body)
  assert.deepEqual([reused.json().data.conversation.id, reused.json().data.reused, reused.json().data.message],
    [empty, true, null])
  await f.addHome()
  const resumed = await send(body)
  assert.equal(resumed.statusCode, 200, resumed.body)
  const data = resumed.json().data
  assert.deepEqual([data.conversation.id, data.message.content, data.reused], [receipt.threadId, body.message, false])
  assert.deepEqual((await f.messages()).map(m => m.id), [data.message.id])
  assert.equal((await f.receipts()).length, 1)
  assert.equal((await decideJobOf(f.prisma, data.message.id)).payload.threadId, receipt.threadId)
})

databaseTest('losing room access between reservation and post cannot return success without a message', async t => {
  const f = await fixture(t)
  const { channelId, senderId } = f.seed
  let denied = 0
  const db = f.prisma.$extends({ query: {
    async $queryRaw({ args, query }) {
      // Deny only the message lookup. The later conversation read could
      // succeed again, which used to yield a 201 with a null message.
      if (!(args as { sql?: string }).sql?.includes('"hasEmailConversation"')) return query(args)
      denied += 1
      const membership = { channelId, userId: senderId }
      await f.prisma.channelMember.deleteMany({ where: membership })
      const result = await query(args)
      await f.prisma.channelMember.create({ data: membership })
      return result
    },
  } }) as unknown as PrismaClient
  const body = opener()
  const failed = await f.client({ db })(body)
  assert.ok(denied > 0, 'the message lookup ran while the person was out of the room')
  assert.equal(failed.statusCode, 404, failed.body)
  assert.equal(failed.json().error.code, 'THREAD_NOT_FOUND')
  assert.equal((await f.receipts()).length, 1)
  assert.equal((await f.messages()).length, 0)
  const recovered = await f.client()(body)
  assert.equal(recovered.statusCode, 200, recovered.body)
  assert.equal(recovered.json().data.message.threadId, (await f.receipts())[0]?.threadId)
})

databaseTest('unbinding after resolving the agent rolls the message and wake back together', async t => {
  const f = await fixture(t)
  const binding = { channelId: f.seed.channelId, agentId: f.agent.id }
  const db = f.prisma.$extends({ query: { message: {
    async create({ args, query }) {
      await f.prisma.agentBinding.deleteMany({ where: binding })
      return query(args)
    },
  } } }) as unknown as PrismaClient
  const body = { ...opener(), channelId: binding.channelId }
  const failed = await f.client({ db })(body)
  assert.equal(failed.statusCode, 404, failed.body)
  assert.equal((await f.messages()).length, 0)
  const [reservation] = await f.receipts()
  assert.ok(reservation?.threadId)
  assert.equal(reservation.messageId, null)
  await f.prisma.agentBinding.create({ data: binding })
  const recovered = await f.client()(body)
  assert.equal(recovered.statusCode, 200, recovered.body)
  const { message } = recovered.json().data
  assert.equal((await decideJobOf(f.prisma, message.id)).payload.threadId, reservation.threadId)
  await f.prisma.message.update({ where: { id: message.id }, data: { editedAt: new Date(), content: 'Revised' } })
  const replay = await f.client()(body)
  assert.equal(replay.statusCode, 200, replay.body)
  assert.equal(replay.json().data.message.id, message.id)
  await f.prisma.message.update({ where: { id: message.id }, data: { deletedAt: new Date() } })
  assert.equal((await f.client()(body)).statusCode, 404)
  assert.equal((await f.receipts())[0]?.messageId, message.id)
})

databaseTest('replay checks current room membership, binding, archive status and agent access before disclosing a receipt', async t => {
  const f = await fixture(t)
  const body = opener()
  const send = f.client()
  const created = await send(body)
  assert.equal(created.statusCode, 201, created.body)
  await f.addHome()
  const { channelId, senderId } = f.seed
  const membership = { channelId, userId: senderId }
  await f.prisma.channelMember.deleteMany({ where: membership })
  assert.equal((await send(body)).statusCode, 404)
  assert.equal((await send({ ...body, message: 'Changed' })).statusCode, 404)
  await f.prisma.channelMember.create({ data: membership })
  await f.prisma.channel.update({ where: { id: channelId }, data: { archivedAt: new Date() } })
  assert.equal((await send(body)).statusCode, 404)
  await f.prisma.channel.update({ where: { id: channelId }, data: { archivedAt: null } })
  await f.prisma.channel.update({ where: { id: channelId }, data: { deletedAt: new Date() } })
  assert.equal((await send(body)).statusCode, 404)
  await f.prisma.channel.update({ where: { id: channelId }, data: { deletedAt: null } })
  const binding = { channelId, agentId: f.agent.id }
  await f.prisma.agentBinding.deleteMany({ where: binding })
  assert.equal((await send(body)).statusCode, 404)
  await f.prisma.agentBinding.create({ data: binding })
  assert.equal((await send(body)).statusCode, 200)
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { deletedAt: new Date() } })
  const hidden = await send(body)
  assert.equal(hidden.statusCode, 404, hidden.body)
  assert.equal(hidden.json().error.code, 'AGENT_NOT_FOUND')
  assert.equal((await f.messages()).length, 1)
  assert.equal((await f.threads()).length, 1)
})

for (const target of ['thread', 'room'] as const) {
  databaseTest(`a deleted ${target} leaves a tombstone and never redirects the opener`, async t => {
    const f = await fixture(t)
    const body = opener()
    const send = f.client()
    const created = await send(body)
    assert.equal(created.statusCode, 201, created.body)
    await f.addHome()
    if (target === 'room') await f.prisma.channel.delete({ where: { id: f.seed.channelId } })
    else await f.prisma.thread.delete({ where: { id: created.json().data.conversation.id } })
    assert.deepEqual((await f.receipts()).map(r => r.threadId), [null])
    const retried = await send(body)
    assert.equal(retried.statusCode, 404, retried.body)
    assert.equal(retried.json().error.code, 'THREAD_NOT_FOUND')
    assert.equal((await f.threads()).length, 0)
    assert.equal((await f.messages()).length, 0)
  })
}

databaseTest('an unsuccessful receipt insert rolls back the new thread with it', async t => {
  const f = await fixture(t)
  let attempted = false
  const db = f.prisma.$extends({ query: { agentConversationStartReceipt: {
    async create() {
      attempted = true
      throw new Error('Receipt insert failed')
    },
  } } }) as unknown as PrismaClient
  const body = opener()
  const response = await f.client({ db })(body)
  assert.equal(response.statusCode, 500, response.body)
  assert.ok(attempted)
  assert.equal((await f.threads()).length, 0)
  assert.equal((await f.receipts()).length, 0)
  assert.equal((await f.client()(body)).statusCode, 201)
})

databaseTest('a different message that took the reserved key cannot be returned as the opener', async t => {
  const f = await fixture(t)
  const { organizationId, teamId, senderId, otherUserId } = f.seed
  const send = f.client()
  for (const userId of [senderId, otherUserId]) {
    const body = opener()
    const reservation = await startAgentConversation(f.prisma, {
      ...body, organizationId, teamId, agentId: f.agent.id, startedByUserId: senderId,
    })
    assert.equal(reservation.kind, 'created')
    await f.prisma.message.create({ data: {
      threadId: reservation.thread.id, userId, role: 'user', clientMessageId: body.clientMessageId,
      content: userId === senderId ? 'Different message' : body.message,
      editedAt: userId === senderId ? new Date() : null,
    } })
    const conflict = await send(body)
    assert.equal(conflict.statusCode, 409, conflict.body)
    assert.equal(conflict.json().error.code, 'MESSAGE_SEND_CONFLICT')
  }
  assert.equal((await f.messages()).length, 2)
  assert.equal(f.announcements.length, 0)
})

databaseTest('the same send key is independent per person, agent and selected team', async t => {
  const f = await fixture(t)
  const { organizationId, senderId, teamId, otherUserId } = f.seed
  const body = opener()
  const send = f.client()
  const first = await send(body)
  const otherPerson = await f.client({ userId: otherUserId })(body)
  const otherAgent = await send(body, (await f.makeAgent()).id)
  for (const response of [first, otherPerson, otherAgent]) assert.equal(response.statusCode, 201, response.body)
  assert.equal(otherPerson.json().data.message.userId, otherUserId)
  assert.equal(new Set([first, otherPerson, otherAgent].map(r => r.json().data.conversation.id)).size, 3)

  // The Personal Assistant is the same agent in both teams, with one DM in each.
  const project = await f.prisma.project.create({ data: { organizationId, name: 'Second' } })
  const team = await f.prisma.team.create({ data: { projectId: project.id, name: 'Second' } })
  await f.prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await f.prisma.teamMember.create({ data: { teamId: team.id, userId: senderId } })
  const home = (selected: string) => ensurePersonalAssistantBootstrap(f.prisma, {
    organizationId, teamId: selected, userId: senderId,
  })
  const here = await home(teamId)
  const there = await home(team.id)
  assert.equal(here.agentId, there.agentId)
  const secondTeam = f.client({ teamId: team.id, projectId: project.id })
  const a = await send(body, here.agentId)
  const b = await secondTeam(body, there.agentId)
  assert.equal(a.statusCode, 201, a.body)
  assert.equal(b.statusCode, 201, b.body)
  assert.equal(a.json().data.conversation.channel.id, here.channelId)
  assert.equal(b.json().data.conversation.channel.id, there.channelId)
  assert.notEqual(a.json().data.conversation.id, b.json().data.conversation.id)
  assert.equal((await send(body, here.agentId)).json().data.message.id, a.json().data.message.id)
})

databaseTest('validation, secret interception and current member restrictions precede reservation and replay', async t => {
  const f = await fixture(t)
  const send = f.client()
  const body = opener()
  const intercepted = { ...body, message: 'ghp_' + 'x'.repeat(36) }
  assert.equal((await send(intercepted)).statusCode, 422)
  assert.equal((await send({ ...body, message: '  ' })).statusCode, 400)
  assert.equal((await send({ ...body, message: 'x'.repeat(CHAT_MESSAGE_MAX_CHARS + 1) })).statusCode, 413)
  assert.equal((await f.threads()).length, 0)
  assert.equal((await f.receipts()).length, 0)
  const first = await send(body)
  assert.equal(first.statusCode, 201, first.body)
  assert.equal((await send(intercepted)).statusCode, 422)
  const allowed = await f.makeAgent()
  const target = { organizationId: f.seed.organizationId, teamId: f.seed.teamId,
    userId: f.seed.senderId, updatedByUserId: f.seed.otherUserId }
  await writeMemberSupervision(f.prisma, { ...target, supervised: true, ageBand: '8-9' })
  await f.prisma.$transaction(tx => writeMemberAgentRules(tx, target,
    current => ({ ...current, allowedAgentIds: [allowed.id] })))
  const denied = await send(body)
  assert.equal(denied.statusCode, 403, denied.body)
  assert.equal(denied.json().error.code, 'AGENT_NOT_ALLOWED')
  assert.equal((await f.messages()).length, 1)
  assert.equal((await f.receipts()).length, 1)
})
