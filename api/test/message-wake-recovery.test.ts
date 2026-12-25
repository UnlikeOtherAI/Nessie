import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'

import { createLocalHumanAuthorityFixture } from './fixtures/local-human-authority.js'
import { createThreadMessage } from '../src/services/message-create.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerCreateThreadMessageRoute } from '../src/routes/thread-message-create.js'
import { actorContextFor, cleanup, seedTeam } from './message-attachment-harness.js'
import { loadRunThinkingLog, loadThreadThinking } from '../src/services/run-thinking.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/** Real commit/replay boundary; only the realtime transport or queue insert fails. */
const withMessages = async (t: test.TestContext, options: {
  failPublish?: boolean; failQueue?: boolean; goalConversation?: boolean
} = {}) => {
  const prisma = new PrismaClient()
  const seed = await seedTeam(prisma)
  const agent = await prisma.agent.create({ data: {
    name: 'Message recovery', organizationId: seed.organizationId, projectId: seed.projectId, teamId: seed.teamId,
  } })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: seed.channelId } })
  if (options.goalConversation) {
    await prisma.thread.update({ where: { id: seed.threadId }, data: { agentId: agent.id } })
  }
  let queueFailures = 0
  const sendingPrisma = options.failQueue ? prisma.$extends({ query: {
    async $executeRaw({ args, query }) {
      // Prisma.Sql contains the canonical topic as an interpolated value.
      if (JSON.stringify(args).includes('orchestrate.decide') && queueFailures++ === 0) {
        throw new Error('Injected orchestrate queue insertion failure')
      }
      return query(args)
    },
  } }) as unknown as PrismaClient : prisma
  const published: string[] = []
  const app = Fastify({ logger: false })
  registerApiErrorHandler(app)
  const authority = createLocalHumanAuthorityFixture(prisma)
  const requireActorContext = authority.install(app, () => actorContextFor(seed, seed.senderId))
  registerCreateThreadMessageRoute(app, {
    ...authority,
    prisma: sendingPrisma,
    requireActorContext,
    buildChannelRealtimeScopes: () => [],
    messageMemoryCaptureConfig: null,
    realtimeHub: { publishWs: async (_scopes: unknown, input: { event: string }) => {
      published.push(input.event)
      if (options.failPublish) throw new Error('Injected NOTIFY failure after commit')
    } },
  } as unknown as Parameters<typeof registerCreateThreadMessageRoute>[1])
  t.after(async () => {
    await app.close()
    await prisma.queueJob.deleteMany({ where: {
      payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: seed.organizationId },
    } })
    await prisma.run.deleteMany({ where: { threadId: seed.threadId } })
    await cleanup(prisma, seed)
    await prisma.$disconnect()
  })
  const send = (key: string, extras: {
    rootMessageId?: string; alsoSendToChannel?: boolean; attachmentIds?: string[]; explicitGoalIntent?: true
  } = {}) => app.inject({
    method: 'POST', url: `/api/v1/messaging/threads/${seed.threadId}/messages`,
    payload: { clientMessageId: key, content: 'hej, mrkni prosím na ten přehled', ...extras },
  })
  const messages = (key: string) => prisma.message.findMany({
    where: { threadId: seed.threadId, clientMessageId: key },
  })
  const wakes = (messageId: string) => prisma.queueJob.findMany({ where: { idempotencyKey: `orchestrate:${messageId}` } })
  const attachment = (uploaderId = seed.senderId, executorCommandId: string | null = null) =>
    prisma.attachment.create({ data: {
      organizationId: seed.organizationId, uploaderId, executorCommandId,
      ...(executorCommandId ? { contentDigest: `sha256:${'a'.repeat(64)}`, contentByteLength: 1 } : {}),
      kind: 'text', mime: 'text/plain', filename: 'recovery.txt', sizeBytes: 1n, storageKey: randomUUID(),
    } })
  return { agentId: agent.id, prisma, seed, published, send, messages, wakes, attachment }
}

const thoughtInput = async (f: Awaited<ReturnType<typeof withMessages>>, options: {
  rootMessageId?: string; userId?: string; waiting?: boolean
} = {}) => {
  const run = await f.prisma.run.create({ data: {
    agentId: f.agentId, threadId: f.seed.threadId, status: 'running',
    replyRootMessageId: options.rootMessageId ?? null,
  } })
  return f.prisma.runSteeringInput.create({ data: {
    id: randomUUID(), content: 'hej, mrkni prosím na ten přehled', runId: run.id,
    userId: options.userId ?? f.seed.senderId,
    ...(options.waiting ? {} : { droppedAt: new Date(), dropReason: 'finished' }),
  } })
}

dbTest('a thought steer sent to its chat exchange keeps its receipt through replay and both thinking reads', async (t) => {
  const f = await withMessages(t)
  const root = await f.prisma.message.create({ data: {
    content: 'the earlier exchange', role: 'user', threadId: f.seed.threadId, userId: f.seed.senderId,
  } })
  for (const rootMessageId of [undefined, root.id]) {
    const input = await thoughtInput(f, { rootMessageId })
    const extras = rootMessageId ? { rootMessageId } : {}
    assert.equal((await f.send(input.id, extras)).statusCode, 201)
    const [message] = await f.messages(input.id)
    assert.ok(message)
    const receipt = await f.prisma.runSteeringInput.findUniqueOrThrow({ where: { id: input.id } })
    assert.equal(receipt.sentMessageId, message.id)
    assert.deepEqual(receipt.sentToChatAt, message.createdAt)
    assert.equal((await f.send(input.id, extras)).statusCode, 200)
    assert.equal((await f.messages(input.id)).length, 1)
    assert.deepEqual(await f.prisma.runSteeringInput.findUniqueOrThrow({ where: { id: input.id } }), receipt)

    const viewer = { organizationId: f.seed.organizationId, teamId: f.seed.teamId,
      userId: f.seed.senderId, uoaIdentity: undefined }
    const live = await loadThreadThinking(f.prisma, f.seed.threadId, viewer)
    const liveInput = live.runs.find((run) => run.runId === input.runId)?.steeringInputs[0]
    assert.equal(liveInput?.sentMessageId, message.id)
    assert.equal(liveInput?.sentToChatAt, message.createdAt.toISOString())
    await f.prisma.run.update({ where: { id: input.runId }, data: { status: 'completed', finishedAt: new Date() } })
    const log = await loadRunThinkingLog(f.prisma, { runId: input.runId, threadId: f.seed.threadId, viewer })
    assert.deepEqual(log?.steeringInputs, [liveInput], 'the receipt survives the run ending and a fresh full read')
  }
})

dbTest('a failed send rolls back the thought steer receipt; retry records only the committed message', async (t) => {
  const f = await withMessages(t, { failQueue: true })
  const input = await thoughtInput(f)
  assert.equal((await f.send(input.id)).statusCode, 500)
  const afterFailure = await f.prisma.runSteeringInput.findUniqueOrThrow({ where: { id: input.id } })
  assert.equal(afterFailure.sentToChatAt, null)
  assert.equal(afterFailure.sentMessageId, null)
  assert.equal((await f.send(input.id)).statusCode, 201)
  const [message] = await f.messages(input.id)
  const receipt = await f.prisma.runSteeringInput.findUniqueOrThrow({ where: { id: input.id } })
  assert.equal(receipt.sentMessageId, message?.id)
})

dbTest('a replay records a dropped input sent by an older writer without creating another message', async (t) => {
  const f = await withMessages(t)
  const input = await thoughtInput(f)
  const message = await f.prisma.message.create({ data: {
    clientMessageId: input.id, content: input.content, metadata: { authorship: 'person' },
    role: 'user', threadId: f.seed.threadId, userId: f.seed.senderId,
  } })
  assert.equal((await f.send(input.id)).statusCode, 200)
  const receipt = await f.prisma.runSteeringInput.findUniqueOrThrow({ where: { id: input.id } })
  assert.equal(receipt.sentMessageId, message.id)
  assert.deepEqual(receipt.sentToChatAt, message.createdAt)
  assert.equal((await f.send(input.id)).statusCode, 200)
  assert.equal((await f.messages(input.id)).length, 1)
  assert.deepEqual(await f.prisma.runSteeringInput.findUniqueOrThrow({ where: { id: input.id } }), receipt)

  const otherInput = await thoughtInput(f)
  await f.prisma.message.create({ data: {
    clientMessageId: otherInput.id, content: 'another author\'s message', metadata: { authorship: 'person' },
    role: 'user', threadId: f.seed.threadId, userId: f.seed.otherUserId,
  } })
  assert.equal((await f.send(otherInput.id)).statusCode, 409, 'another author\'s key remains a send conflict')
  const untouched = await f.prisma.runSteeringInput.findUniqueOrThrow({ where: { id: otherInput.id } })
  assert.equal(untouched.sentMessageId, null)
  assert.equal(untouched.sentToChatAt, null)
})

dbTest('chat receipts require the dropped input\'s own author and exchange', async (t) => {
  const f = await withMessages(t)
  const root = await f.prisma.message.create({ data: {
    content: 'another exchange', role: 'user', threadId: f.seed.threadId, userId: f.seed.senderId,
  } })
  const otherThread = await f.prisma.thread.create({ data: { channelId: f.seed.channelId } })
  const inputs = [
    await thoughtInput(f, { userId: f.seed.otherUserId }),
    await thoughtInput(f, { waiting: true }),
    await thoughtInput(f, { rootMessageId: root.id }),
    await thoughtInput(f),
  ]
  for (const input of inputs.slice(0, 3)) assert.equal((await f.send(input.id)).statusCode, 201)
  const elsewhere = await createThreadMessage(f.prisma, {
    actorContext: actorContextFor(f.seed, f.seed.senderId), clientMessageId: inputs[3]!.id,
    content: 'elsewhere', threadId: otherThread.id, userId: f.seed.senderId,
  })
  assert.equal(elsewhere.kind, 'created')
  await f.prisma.message.deleteMany({ where: { threadId: otherThread.id } })
  for (const input of inputs) {
    const row = await f.prisma.runSteeringInput.findUniqueOrThrow({ where: { id: input.id } })
    assert.equal(row.sentMessageId, null)
    assert.equal(row.sentToChatAt, null)
  }
})

dbTest('Set goal send keeps its exact human marker through replay and refuses intent replacement', async (t) => {
  const f = await withMessages(t, { goalConversation: true })
  const key = randomUUID()
  assert.equal((await f.send(key, { explicitGoalIntent: true })).statusCode, 201)
  const [source] = await f.messages(key)
  assert.equal((source?.metadata as Record<string, unknown>).explicitGoalIntent, true)
  assert.equal((await f.send(key, { explicitGoalIntent: true })).statusCode, 200)
  const conflict = await f.send(key)
  assert.equal(conflict.statusCode, 409)
  assert.equal(conflict.json().error.code, 'MESSAGE_INTENT_CONFLICT')
  assert.equal((await f.messages(key)).length, 1)
  assert.equal((await f.wakes(source!.id)).length, 1)
  const ordinaryKey = randomUUID()
  assert.equal((await f.send(ordinaryKey)).statusCode, 201)
  assert.equal((await f.send(ordinaryKey, { explicitGoalIntent: true })).statusCode, 409)
})

dbTest('Set goal cannot reuse another human or an agent message send key', async (t) => {
  const f = await withMessages(t, { goalConversation: true })
  const otherKey = randomUUID()
  await f.prisma.message.create({ data: { clientMessageId: otherKey, content: 'other person',
    metadata: { authorship: 'person', explicitGoalIntent: true }, role: 'user',
    threadId: f.seed.threadId, userId: f.seed.otherUserId } })
  const other = await f.send(otherKey, { explicitGoalIntent: true })
  assert.equal(other.statusCode, 409)
  assert.equal(other.json().error.code, 'MESSAGE_SEND_CONFLICT')
  const agentId = (await f.prisma.agentBinding.findFirstOrThrow({ where: {
    channelId: f.seed.channelId,
  } })).agentId
  const agentKey = randomUUID()
  await f.prisma.message.create({ data: { agentId, clientMessageId: agentKey, content: 'agent output',
    metadata: { explicitGoalIntent: true }, role: 'assistant', threadId: f.seed.threadId } })
  const agent = await f.send(agentKey, { explicitGoalIntent: true })
  assert.equal(agent.statusCode, 409)
  assert.equal(agent.json().error.code, 'MESSAGE_SEND_CONFLICT')
})

dbTest('publication failure cannot lose a committed message wake; same-key retry confirms it once', async (t) => {
  const f = await withMessages(t, { failPublish: true })
  const key = randomUUID()
  const first = await f.send(key)
  assert.equal(first.statusCode, 201, first.body)
  const [message] = await f.messages(key)
  assert.ok(message)
  assert.equal((await f.wakes(message.id)).length, 1)
  const retry = await f.send(key)
  assert.equal(retry.statusCode, 200, retry.body)
  assert.equal(retry.json().data.message.id, message.id)
  assert.equal((await f.messages(key)).length, 1)
  assert.equal((await f.wakes(message.id)).length, 1)
  assert.deepEqual(f.published, ['message.new'], 'replay does not repeat publications')
})

dbTest('transactional queue failure rolls back the message; retry commits exactly one message and wake', async (t) => {
  const f = await withMessages(t, { failQueue: true })
  const key = randomUUID()
  const first = await f.send(key)
  assert.equal(first.statusCode, 500, first.body)
  assert.equal((await f.messages(key)).length, 0)
  assert.deepEqual(f.published, [], 'an uncommitted message is never announced')
  const retry = await f.send(key)
  assert.equal(retry.statusCode, 201, retry.body)
  const [message] = await f.messages(key)
  assert.ok(message)
  assert.equal((await f.wakes(message.id)).length, 1)
  assert.equal((await f.send(key)).statusCode, 200)
  assert.equal((await f.messages(key)).length, 1)
  assert.equal((await f.wakes(message.id)).length, 1)
})

dbTest('lost acknowledgement and concurrent retries never enqueue a second wake, even after completion', async (t) => {
  const f = await withMessages(t)
  const key = randomUUID()
  const responses = await Promise.all([f.send(key), f.send(key)])
  assert.deepEqual(responses.map((response) => response.statusCode).sort(), [200, 201])
  const [message] = await f.messages(key)
  assert.ok(message)
  const [wake] = await f.wakes(message.id)
  assert.ok(wake)
  await f.prisma.queueJob.update({ where: { id: wake.id }, data: { status: 'completed' } })
  assert.equal((await f.send(key)).statusCode, 200)
  assert.equal((await f.messages(key)).length, 1)
  assert.equal((await f.wakes(message.id)).length, 1)
  assert.equal((await f.wakes(message.id))[0]?.status, 'completed')
})

dbTest('reply publication failures preserve one wake and do not wake the informational channel copy', async (t) => {
  const f = await withMessages(t, { failPublish: true })
  const root = await f.prisma.message.create({ data: {
    threadId: f.seed.threadId, userId: f.seed.senderId, content: 'Original', role: 'user',
  } })
  const key = randomUUID()
  const extras = { rootMessageId: root.id, alsoSendToChannel: true }
  const first = await f.send(key, extras)
  assert.equal(first.statusCode, 201, first.body)
  const [reply] = await f.messages(key)
  assert.ok(reply)
  assert.equal(reply.rootMessageId, root.id)
  assert.equal((await f.wakes(reply.id)).length, 1)
  const before = await f.prisma.message.count({ where: { threadId: f.seed.threadId } })
  assert.equal(before, 3)
  assert.equal((await f.send(key, extras)).statusCode, 200)
  assert.equal(await f.prisma.message.count({ where: { threadId: f.seed.threadId } }), before)
  assert.equal((await f.wakes(reply.id)).length, 1)
  assert.deepEqual(f.published, ['message.reply', 'message.reply.meta', 'message.new'])
})

dbTest('attachment links and wake commit together with unchanged ownership and executor-image exclusions', async (t) => {
  const f = await withMessages(t, { failPublish: true })
  const mine = await f.attachment()
  const theirs = await f.attachment(f.seed.otherUserId)
  const executor = await f.attachment(f.seed.senderId, randomUUID())
  const key = randomUUID()
  const sent = await f.send(key, { attachmentIds: [mine.id, theirs.id, executor.id] })
  assert.equal(sent.statusCode, 201, sent.body)
  const [message] = await f.messages(key)
  assert.ok(message)
  assert.equal((await f.wakes(message.id)).length, 1)
  assert.equal((await f.prisma.attachment.findUniqueOrThrow({ where: { id: mine.id } })).messageId, message.id)
  for (const id of [theirs.id, executor.id]) {
    assert.equal((await f.prisma.attachment.findUniqueOrThrow({ where: { id } })).messageId, null)
  }
  assert.equal(sent.json().data.message.attachmentCount, 1)
  assert.equal((await f.send(key, { attachmentIds: [mine.id] })).statusCode, 200)
})

dbTest('an enqueue failure rolls back attachment links so the same draft can safely retry', async (t) => {
  const f = await withMessages(t, { failQueue: true })
  const mine = await f.attachment()
  const key = randomUUID()
  const extras = { attachmentIds: [mine.id] }
  assert.equal((await f.send(key, extras)).statusCode, 500)
  assert.equal((await f.messages(key)).length, 0)
  assert.equal((await f.prisma.attachment.findUniqueOrThrow({ where: { id: mine.id } })).messageId, null)
  assert.equal((await f.send(key, extras)).statusCode, 201)
  const [message] = await f.messages(key)
  assert.ok(message)
  assert.equal((await f.prisma.attachment.findUniqueOrThrow({ where: { id: mine.id } })).messageId, message.id)
  assert.equal((await f.wakes(message.id)).length, 1)
})

dbTest('a send without its authorizer rolls back the message, attachments and agent wake', async (t) => {
  const world = await withMessages(t)
  const file = await world.attachment()
  const key = randomUUID()
  await assert.rejects(createThreadMessage(world.prisma, {
    attachmentIds: [file.id], clientMessageId: key, content: 'prosím mrkni na přiložený soubor',
    threadId: world.seed.threadId, userId: world.seed.senderId,
  }), /Message agent wake requires its authorizer context/)
  assert.deepEqual(await world.messages(key), [])
  assert.equal((await world.prisma.attachment.findUniqueOrThrow({ where: { id: file.id } })).messageId, null)
  assert.equal(await world.prisma.queueJob.count({ where: {
    topic: 'orchestrate.decide',
    payload: { path: ['actorContext', 'tenant', 'organizationId'], equals: world.seed.organizationId },
  } }), 0)
})

dbTest('a DM send is waiting for its active run at commit, once, before the decide job runs', async t => {
  const f = await withMessages(t)
  const { channelId, threadId, senderId, otherUserId } = f.seed
  await f.prisma.channel.update({ where: { id: channelId }, data: {
    type: 'dm', members: { deleteMany: { userId: otherUserId } },
  } })
  const older = await f.prisma.message.create({ data: {
    role: 'user', threadId, userId: senderId, content: 'starší dotaz',
  } })
  const run = await f.prisma.run.create({ data: {
    agentId: f.agentId, threadId, status: 'running', steeringRequesterUserId: senderId,
  } })
  const waiting = () => f.prisma.runThreadPendingMessage.findMany({ where: { threadId }, orderBy: { seq: 'asc' } })
  const key = randomUUID()
  assert.equal((await f.send(key)).statusCode, 201)
  assert.equal((await f.send(key)).statusCode, 200)
  assert.equal((await f.send(randomUUID())).statusCode, 201)
  assert.equal((await f.send(randomUUID(), { rootMessageId: older.id })).statusCode, 201)
  const rows = await waiting()
  assert.equal(rows.length, 2)
  assert.equal(rows[0]!.messageId, (await f.messages(key))[0]!.id)
  for (const row of rows) {
    assert.equal((await f.wakes(row.messageId)).length, 1)
    assert.ok(row.triggerDeliveryId)
    assert.equal(row.replyPlacement, 'channel')
  }
  await f.prisma.run.update({ where: { id: run.id }, data: { replyRootMessageId: older.id } })
  assert.equal((await f.send(randomUUID(), { rootMessageId: older.id })).statusCode, 201)
  assert.deepEqual((await waiting()).map(row => row.replyPlacement), ['channel', 'channel', 'thread'])
  assert.equal(await f.prisma.run.count({ where: { threadId } }), 1)
})
