import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AgentCommunicationPageSchema, createApiResponseSchema, type AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'
import {
  AgentCommunicationCursorError, getAgentCommunication, listAgentCommunications, recordManualStartDelivery,
} from '@nessie/team-admin'

import { seed } from './disclosure-read-fixtures.js'
import { registerAgentCommunicationRoutes } from '../src/routes/agent-communications.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

async function communicationHistory(t: TestContext) {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.insiderId, fixture.outsiderId] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.updateMany({
    where: { organizationId: fixture.organizationId, userId: fixture.outsiderId }, data: { role: 'owner' },
  })
  const actor: AuthorizedActionContext = {
    actor: { actorId: fixture.outsiderId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: fixture.organizationId, teamId: fixture.teamId },
    actionContext: { requestId: suffix },
  }
  const privateChannel = () => prisma.channel.create({ data: {
    organizationId: fixture.organizationId, projectId: fixture.projectId, teamId: fixture.teamId,
    type: 'standard', visibility: 'private', label: 'private destination', slug: `private-${suffix.slice(0, 8)}`,
  } })
  return { prisma, fixture, actor, suffix, privateChannel }
}

async function communicationDelegation(t: TestContext) {
  const { prisma, fixture, actor, suffix, privateChannel } = await communicationHistory(t)
  const parent = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, status: 'completed',
  } })
  const target = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, status: 'completed',
  } })
  await prisma.message.create({ data: {
    threadId: fixture.threadId, role: 'system', content: `hidden-system-canary-${suffix}`,
  } })
  const longBrief = 'Plný autorizovaný úkol '.repeat(80)
  const result = 'Hotovo, všechny původní kroky jsou dokončené.'.repeat(30)
  const delegation = await prisma.agentDelegation.create({ data: {
    organizationId: fixture.organizationId, coordinatorAgentId: fixture.agentId, targetAgentId: fixture.agentId,
    rootRunId: parent.id, parentRunId: parent.id, targetRunId: target.id, kind: 'specialist',
    status: 'completed', correlationKey: suffix, depth: 1, brief: longBrief, resultText: result,
    actorContext: {}, returnThreadId: fixture.threadId, finishedAt: new Date(),
  } })
  return { prisma, fixture, actor, suffix, target, delegation, longBrief, result, privateChannel }
}

databaseTest('communication details return the full readable delegation and exclude hidden system messages', async t => {
  const { prisma, fixture, actor, delegation, longBrief, result } = await communicationDelegation(t)
  let capturedChannels: string[] = []
  const detail = await getAgentCommunication(prisma, actor, fixture.agentId, `delegation:${delegation.id}`, {
    onRead: source => { capturedChannels = source.channelIds },
  })
  assert.deepEqual(capturedChannels, [fixture.channelId])
  assert.deepEqual(detail?.messages.map(message => message.content), [longBrief, result])
  assert.ok(!JSON.stringify(detail).includes('hidden-system-canary'))
  assert.equal(await getAgentCommunication(prisma, actor, fixture.agentId, 'delegation:------------------------------------'), null)
})

databaseTest('delegation details and list recheck target, result and selected team visibility', async t => {
  const { prisma, fixture, actor, suffix, target, delegation, privateChannel } = await communicationDelegation(t)
  const restricted = await privateChannel()
  const privateThread = await prisma.thread.create({ data: { channelId: restricted.id } })
  await prisma.run.update({ where: { id: target.id }, data: { threadId: privateThread.id } })
  assert.equal(await getAgentCommunication(prisma, actor, fixture.agentId, `delegation:${delegation.id}`), null)
  await prisma.run.update({ where: { id: target.id }, data: { threadId: fixture.threadId } })
  await prisma.agentDelegation.update({ where: { id: delegation.id }, data: {
    resultDisclosureBasis: [{ scopeType: 'channel', scopeId: restricted.id }],
    resultPrivateSources: [{ sourceChannelId: restricted.id, sourceAuthorUserId: fixture.insiderId }],
  } })
  assert.equal(await getAgentCommunication(prisma, actor, fixture.agentId, `delegation:${delegation.id}`), null)
  const deniedList = await listAgentCommunications(prisma, actor, fixture.agentId, { cursorSecret: suffix, q: 'Plný' })
  assert.deepEqual(deniedList?.data.items, [])
  assert.equal(await getAgentCommunication(prisma, {
    ...actor, tenant: { ...actor.tenant, teamId: randomUUID() },
  }, fixture.agentId, `delegation:${delegation.id}`), null)
})

databaseTest('communication details correlate mailbox replies and recheck their source before returning them', async t => {
  const { prisma, fixture, actor, privateChannel } = await communicationHistory(t)
  const { id: mailboxId } = await prisma.agentMailboxMessage.create({ data: {
    organizationId: fixture.organizationId, fromAgentId: fixture.agentId, toAgentId: fixture.agentId,
    threadId: fixture.threadId, channelId: fixture.channelId, subject: 'Update 30', body: 'Actual colleague update 30',
  } })
  const trigger = await prisma.message.create({ data: {
    threadId: fixture.threadId, role: 'system', content: 'Hidden mailbox prompt',
    clientMessageId: `mailbox:${mailboxId}`,
  } })
  const recipientRun = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, triggerMessageId: trigger.id, status: 'completed',
  } })
  const actualReply = await prisma.message.create({ data: {
    threadId: fixture.threadId, agentId: fixture.agentId, role: 'assistant', content: 'Actual correlated reply',
    clientMessageId: `run-reply:${recipientRun.id}`,
  } })
  await prisma.message.create({ data: {
    threadId: fixture.threadId, agentId: fixture.agentId, role: 'assistant', content: 'Unrelated later message',
  } })
  const mailboxDetail = await getAgentCommunication(prisma, actor, fixture.agentId, `mailbox:${mailboxId}`)
  assert.deepEqual(mailboxDetail?.messages.map((message) => message.content), [
    'Actual colleague update 30', 'Actual correlated reply',
  ])
  const restricted = await privateChannel()
  await prisma.messageBasisScope.create({ data: {
    organizationId: fixture.organizationId, messageId: actualReply.id,
    scopeType: 'channel', scopeId: restricted.id,
  } })
  assert.equal(await getAgentCommunication(prisma, actor, fixture.agentId, `mailbox:${mailboxId}`), null)
})

async function pagedExchanges(t: TestContext) {
  const world = await communicationDelegation(t)
  const { prisma, fixture } = world
  const mailbox = Array.from({ length: 31 }, (_, index) => ({
    id: randomUUID(), organizationId: fixture.organizationId, fromAgentId: fixture.agentId,
    toAgentId: fixture.agentId, threadId: fixture.threadId, channelId: fixture.channelId,
    subject: `Update ${index}`, body: `Actual colleague update ${index}`,
    updatedAt: new Date(Date.UTC(2024, 0, 1, 0, index)),
  }))
  const seedRows = (start: number, end: number) => prisma.agentMailboxMessage.createMany({ data: mailbox.slice(start, end) })
  const ids = (start: number, end: number) => mailbox.slice(start, end).reverse().map(row => `mailbox:${row.id}`)
  return { ...world, seedRows, ids }
}

databaseTest('the first half of a 32-exchange history has the expected order and binds search to its cursor', async t => {
  const { prisma, fixture, actor, suffix, delegation, seedRows, ids } = await pagedExchanges(t)
  await seedRows(0, 31)
  const app = Fastify()
  t.after(() => app.close())
  registerAgentCommunicationRoutes(app, {
    prisma, authSecret: suffix, requireActorContext: () => actor, requireUserActor: () => true,
  } as never)
  const response = await app.inject({ method: 'GET', url: `/api/v1/agents/${fixture.agentId}/communications?limit=16` })
  assert.equal(response.statusCode, 200, response.body)
  const envelope = createApiResponseSchema(AgentCommunicationPageSchema).parse(response.json())
  assert.equal(envelope.meta?.prevCursor, null)
  assert.deepEqual(envelope.data.items.map(item => item.id), [`delegation:${delegation.id}`, ...ids(16, 31)])
  assert.equal(envelope.meta?.hasMore, true)
  const cursor = envelope.meta?.nextCursor
  assert.ok(cursor)
  await assert.rejects(listAgentCommunications(prisma, actor, fixture.agentId, {
    cursorSecret: suffix, cursor, q: 'different-search',
  }), AgentCommunicationCursorError)
  const filtered = await listAgentCommunications(prisma, actor, fixture.agentId, { cursorSecret: suffix, q: 'Update 30' })
  assert.deepEqual(filtered?.data.items.map(item => item.id), ids(30, 31))
})

databaseTest('a real keyset cursor reaches exactly the last 16 exchanges of a 32-exchange history', async t => {
  const { prisma, fixture, actor, suffix, delegation, seedRows, ids } = await pagedExchanges(t)
  await seedRows(0, 17)
  const page = (limit: number, cursor?: string) =>
    listAgentCommunications(prisma, actor, fixture.agentId, { cursorSecret: suffix, limit, cursor })
  // Obtain the same boundary from the real reader before filling in rows newer than that boundary.
  const boundary = await page(2)
  assert.deepEqual(boundary?.data.items.map(item => item.id), [`delegation:${delegation.id}`, ...ids(16, 17)])
  assert.ok(boundary?.meta.nextCursor)
  await seedRows(17, 31)
  const tail = await page(16, boundary.meta.nextCursor)
  assert.deepEqual(tail?.data.items.map(item => item.id), ids(0, 16))
  assert.equal(tail?.meta.nextCursor, null)
})

async function orderedExchanges(t: TestContext) {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seed(prisma, suffix)
  const jobKeys: string[] = []
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: jobKeys } } })
    await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.insiderId, fixture.outsiderId] } } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.updateMany({
    where: { organizationId: fixture.organizationId, userId: fixture.outsiderId }, data: { role: 'owner' },
  })
  const actor: AuthorizedActionContext = {
    actor: { actorId: fixture.outsiderId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: fixture.organizationId, teamId: fixture.teamId },
    actionContext: { requestId: suffix },
  }
  // Well before now: the list reads up to its own snapshot instant.
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 4, 8, minute))
  const peer = await prisma.agent.create({ data: {
    organizationId: fixture.organizationId, projectId: fixture.projectId, teamId: fixture.teamId, name: 'Peer',
  } })
  const parent = await prisma.run.create({ data: { agentId: peer.id, threadId: fixture.threadId, status: 'completed' } })
  const delegate = async (coordinatorAgentId: string, targetAgentId: string, minute: number) => {
    return prisma.agentDelegation.create({ data: {
      organizationId: fixture.organizationId, coordinatorAgentId, targetAgentId,
      rootRunId: parent.id, parentRunId: parent.id, kind: 'specialist', status: 'completed',
      correlationKey: randomUUID(), depth: 1, brief: `Brief ${minute}`, actorContext: {},
      returnThreadId: fixture.threadId, updatedAt: at(minute),
    } })
  }
  const incoming = await delegate(peer.id, fixture.agentId, 1)
  const unrelated = await delegate(peer.id, peer.id, 50)
  const mailbox = async (minute: number) => {
    return prisma.agentMailboxMessage.create({ data: {
      organizationId: fixture.organizationId, fromAgentId: peer.id, toAgentId: fixture.agentId,
      threadId: fixture.threadId, channelId: fixture.channelId, body: `Update ${minute}`, updatedAt: at(minute),
    } })
  }
  const reply = (runId: string, minute: number) => prisma.message.create({ data: {
    threadId: fixture.threadId, agentId: fixture.agentId, role: 'assistant', content: `Reply ${minute}`,
    clientMessageId: `run-reply:${runId}`, createdAt: at(minute),
  } })
  // Answered by the run its own trigger started.
  const byTrigger = await mailbox(2)
  const trigger = await prisma.message.create({ data: {
    threadId: fixture.threadId, role: 'system', content: 'Prompt', clientMessageId: `mailbox:${byTrigger.id}`,
  } })
  const triggeredRun = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, triggerMessageId: trigger.id, status: 'completed',
  } })
  await reply(triggeredRun.id, 40)
  // Answered by a batched run its source names.
  const byBatch = await mailbox(3)
  const kickoff = await prisma.message.create({ data: { threadId: fixture.threadId, role: 'system', content: 'Batch' } })
  const batchRun = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, triggerMessageId: kickoff.id, status: 'completed',
  } })
  await prisma.message.create({ data: {
    threadId: fixture.threadId, role: 'system', content: 'Batched brief', clientMessageId: `mailbox:${byBatch.id}`,
    metadata: { mailboxReplyRunId: batchRun.id },
  } })
  await reply(batchRun.id, 30)
  // Answered by the completion follow-up its dispatched run delivered.
  const byFollowUp = await mailbox(4)
  const followUpRun = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, status: 'completed',
  } })
  const delivered = await prisma.message.create({ data: {
    threadId: fixture.threadId, agentId: fixture.agentId, role: 'assistant', content: 'Follow-up', createdAt: at(20),
  } })
  const dispatchKey = `mailbox:${byFollowUp.id}`
  const followUpKey = `run-completion-followup:${followUpRun.id}`
  jobKeys.push(dispatchKey, followUpKey)
  await prisma.queueJob.createMany({ data: [
    { topic: 'agent.mailbox', idempotencyKey: dispatchKey, payload: { runId: followUpRun.id }, status: 'completed' },
    { topic: 'run.completion_followup', idempotencyKey: followUpKey, status: 'completed',
      payload: { delivery: { kind: 'message', messageId: delivered.id } } },
  ] })
  // Unanswered: its own update time.
  const quiet = await mailbox(5)

  const expected = [
    `mailbox:${byTrigger.id}`, `mailbox:${byBatch.id}`, `mailbox:${byFollowUp.id}`,
    `mailbox:${quiet.id}`, `delegation:${incoming.id}`,
  ]
  return { prisma, actor, fixture, suffix, peer, expected, unrelated }
}

databaseTest('the list orders exchanges by their latest linked reply and reads each delegation side', async t => {
  const { prisma, actor, fixture, suffix, peer, expected, unrelated } = await orderedExchanges(t)
  const whole = await listAgentCommunications(prisma, actor, fixture.agentId, { cursorSecret: suffix })
  assert.deepEqual(whole?.data.items.map((item) => item.id), expected)
  assert.ok(!whole?.data.items.some((item) => item.id === `delegation:${unrelated.id}`),
    'a delegation between two other agents is not this agent\'s')
  const peerSide = await listAgentCommunications(prisma, actor, peer.id, { cursorSecret: suffix, q: unrelated.brief })
  assert.deepEqual(peerSide?.data.items.map(item => item.id), [`delegation:${unrelated.id}`])
  assert.equal(await listAgentCommunications(prisma, {
    ...actor, tenant: { ...actor.tenant, teamId: randomUUID() },
  }, fixture.agentId, { cursorSecret: suffix }), null, 'another selected team reads nothing')
})

databaseTest('keyset pages preserve the order of replies, follow-ups and unanswered exchanges', async t => {
  const { prisma, actor, fixture, suffix, expected } = await orderedExchanges(t)
  const paged: string[] = []
  let cursor: string | undefined
  do {
    const page = await listAgentCommunications(prisma, actor, fixture.agentId, {
      cursorSecret: suffix, cursor, limit: 2,
    })
    paged.push(...(page?.data.items ?? []).map((item) => item.id))
    cursor = page?.meta.nextCursor ?? undefined
  } while (cursor)
  assert.deepEqual(paged, expected, 'keyset pages walk the same order')
})

databaseTest('sender history includes delivered updates and excludes delegation-only General containers', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seed(prisma, suffix)
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.insiderId, fixture.outsiderId] } } })
    await prisma.$disconnect()
  })
  const { listAgentConversationsForUser } = await import('@nessie/team-admin')
  await prisma.agentBinding.create({ data: { agentId: fixture.agentId, channelId: fixture.channelId } })
  const recipient = await prisma.agent.create({ data: {
    organizationId: fixture.organizationId, projectId: fixture.projectId, teamId: fixture.teamId, name: 'Recipient',
  } })
  await prisma.agentBinding.create({ data: { agentId: recipient.id, channelId: fixture.channelId } })
  const targetThread = await prisma.thread.create({ data: {
    channelId: fixture.channelId, agentId: recipient.id, title: 'Recipient conversation',
  } })
  await prisma.message.create({ data: {
    threadId: targetThread.id, role: 'assistant', agentId: fixture.agentId, content: 'An authorized update',
    metadata: { agentConversationDelivery: {
      hop: 1, sourceThreadId: fixture.threadId, recipientAgentId: recipient.id,
    } },
  } })
  const delegatedThread = await prisma.thread.create({ data: {
    channelId: fixture.channelId, title: 'Delegated assignment',
  } })
  const parent = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, status: 'completed',
  } })
  const delegation = await prisma.agentDelegation.create({ data: {
    organizationId: fixture.organizationId, rootRunId: parent.id, parentRunId: parent.id,
    coordinatorAgentId: fixture.agentId, targetAgentId: fixture.agentId, returnThreadId: fixture.threadId,
    kind: 'specialist', correlationKey: suffix, depth: 1, brief: 'Delegated work', actorContext: {},
  } })
  await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: delegatedThread.id, delegationInvocationId: delegation.id, status: 'completed',
  } })
  await prisma.message.create({ data: { threadId: delegatedThread.id, role: 'system', content: 'Hidden prompt' } })
  const page = await listAgentConversationsForUser(prisma, {
    agentId: fixture.agentId, organizationId: fixture.organizationId, teamId: fixture.teamId,
    userId: fixture.outsiderId, search: 'Recipient',
  })
  assert.ok(page?.data.some((row) => row.id === targetThread.id))
  const unfiltered = await listAgentConversationsForUser(prisma, {
    agentId: fixture.agentId, organizationId: fixture.organizationId,
    teamId: fixture.teamId, userId: fixture.outsiderId,
  })
  assert.ok(!unfiltered?.data.some((row) => row.id === delegatedThread.id))
  await prisma.agent.update({ where: { id: recipient.id }, data: {
    visibility: 'private', ownerUserId: fixture.insiderId,
  } })
  const recipientRevoked = await listAgentConversationsForUser(prisma, {
    agentId: fixture.agentId, organizationId: fixture.organizationId, teamId: fixture.teamId,
    userId: fixture.outsiderId, search: 'Recipient',
  })
  assert.deepEqual(recipientRevoked?.data, [])
  const oldHome = await prisma.channel.create({ data: {
    organizationId: fixture.organizationId, projectId: fixture.projectId, teamId: fixture.teamId,
    type: 'dm', visibility: 'private', label: 'Old private home',
  } })
  await prisma.agentBinding.create({ data: { agentId: fixture.agentId, channelId: oldHome.id } })
  await prisma.channelMember.create({ data: { channelId: oldHome.id, userId: fixture.outsiderId } })
  const oldThread = await prisma.thread.create({ data: { channelId: oldHome.id, agentId: fixture.agentId } })
  await prisma.message.create({ data: { threadId: oldThread.id, role: 'user', content: 'Earlier authorized work' } })
  await prisma.agent.update({ where: { id: fixture.agentId }, data: {
    visibility: 'private', ownerUserId: fixture.insiderId,
  } })
  const revoked = await listAgentConversationsForUser(prisma, {
    agentId: fixture.agentId, organizationId: fixture.organizationId, teamId: fixture.teamId,
    userId: fixture.outsiderId,
  })
  assert.equal(revoked, null)
})

databaseTest('every legacy mailbox brief in a pending batch retains its exact reply and metadata', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const fixture = await seed(prisma, suffix)
  let receivingRunId: string | null = null
  t.after(async () => {
    if (receivingRunId) await prisma.queueJob.deleteMany({ where: { idempotencyKey: `run:batch:${receivingRunId}` } })
    await prisma.organization.deleteMany({ where: { id: fixture.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [fixture.insiderId, fixture.outsiderId] } } })
    await prisma.$disconnect()
  })
  const { claimThreadRunOrPend, drainPendingThreadMessages } = await import('@nessie/db')
  await prisma.organizationMember.updateMany({
    where: { organizationId: fixture.organizationId, userId: fixture.outsiderId }, data: { role: 'owner' },
  })
  const actor: AuthorizedActionContext = {
    actor: { actorId: fixture.outsiderId, actorType: 'user', roles: ['owner'] },
    tenant: { organizationId: fixture.organizationId, teamId: fixture.teamId }, actionContext: { requestId: suffix },
  }
  const blocker = await prisma.run.create({ data: {
    agentId: fixture.agentId, threadId: fixture.threadId, status: 'running',
  } })
  const mailboxIds: string[] = []
  const triggerIds: string[] = []
  for (let index = 0; index < 2; index++) {
    const mailboxId = randomUUID()
    const mailbox = await prisma.$transaction(async (tx) => {
      const receipt = await recordManualStartDelivery(tx, actor, { agentId: fixture.agentId }, {
        kind: 'mailbox_dispatch', subjectId: mailboxId, actionKey: mailboxId,
        binding: { channelId: fixture.channelId, threadId: fixture.threadId },
      })
      return tx.agentMailboxMessage.create({ data: {
        id: mailboxId, organizationId: fixture.organizationId, fromAgentId: fixture.agentId, toAgentId: fixture.agentId,
        actorId: fixture.outsiderId, actorType: 'user', triggerDeliveryId: receipt.triggerDeliveryId,
        threadId: fixture.threadId, channelId: fixture.channelId, body: `Brief ${index}`,
      } })
    })
    const kickoff = await prisma.message.create({ data: {
      threadId: fixture.threadId, role: 'system', content: mailbox.body, metadata: { retained: { index } },
    } })
    mailboxIds.push(mailbox.id)
    triggerIds.push(kickoff.id)
    const claim = await prisma.$transaction((tx) => claimThreadRunOrPend(tx, {
      agentId: fixture.agentId, threadId: fixture.threadId,
      pending: { actorContext: actor, channelId: fixture.channelId, interactive: false,
        messageId: kickoff.id, mailboxMessageId: mailbox.id },
    }))
    assert.equal(claim, 'pended')
  }
  // Legacy pending rows did not copy the mailbox's admission into the batch.
  await prisma.$executeRaw`UPDATE run_thread_pending_messages pending
    SET created_at = fence.cutoff - INTERVAL '1 second'
    FROM independent_run_admission_fence fence WHERE pending.thread_id = ${fixture.threadId}::uuid`
  await prisma.run.update({ where: { id: blocker.id }, data: { status: 'completed' } })
  receivingRunId = await drainPendingThreadMessages(prisma, { agentId: fixture.agentId, threadId: fixture.threadId })
  assert.ok(receivingRunId)
  await prisma.run.update({ where: { id: receivingRunId }, data: { status: 'completed' } })
  const reply = await prisma.message.create({ data: {
    threadId: fixture.threadId, agentId: fixture.agentId, role: 'assistant', content: 'Completed both briefs',
    clientMessageId: `run-reply:${receivingRunId}`,
  } })
  for (let index = 0; index < 2; index++) {
    const trigger = await prisma.message.findUniqueOrThrow({ where: { id: triggerIds[index] } })
    assert.deepEqual(trigger.metadata, { retained: { index }, mailboxReplyRunId: receivingRunId })
    assert.equal(trigger.clientMessageId, `mailbox:${mailboxIds[index]}`)
    const detail = await getAgentCommunication(prisma, actor, fixture.agentId, `mailbox:${mailboxIds[index]}`)
    assert.deepEqual(detail?.messages.map((message) => message.content), [`Brief ${index}`, 'Completed both briefs'])
  }
  assert.equal(await prisma.runThreadPendingMessage.count({ where: {
    agentId: fixture.agentId, threadId: fixture.threadId,
  } }), 0)
  const source = await prisma.channel.create({ data: {
    organizationId: fixture.organizationId, projectId: fixture.projectId, teamId: fixture.teamId,
    type: 'standard', visibility: 'private', label: 'Private source', slug: `source-${suffix.slice(0, 8)}`,
  } })
  await prisma.messageBasisScope.create({ data: {
    messageId: reply.id, organizationId: fixture.organizationId, scopeType: 'channel', scopeId: source.id,
  } })
  for (const mailboxId of mailboxIds) {
    assert.equal(await getAgentCommunication(prisma, actor, fixture.agentId, `mailbox:${mailboxId}`), null)
  }
})
