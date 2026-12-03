import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema,
  CLIENTS_REPLY_PURPOSE,
  COMMS_ATTENTION_ALERT_TOPIC,
} from '@nessie/schemas'
import { importCommsMetaEvents } from '@nessie/team-admin'

import { queueClientsReplyRun, wakeClientsConversation } from '../../src/control/clients-reply-run.js'
import { rerenderClientsReplyKickoff } from '../../src/control/clients-reply-kickoff.js'
import { revalidateClientsReplyRunAdmission } from '../../src/run/execute/clients-reply-admission.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { CUSTOMER_TEXT, withClients, type ClientsFixture } from './clients-fixture.js'
import { graphId } from './comms-meta-fixture.js'

/*
 * A customer's message wakes the channel's agent
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §6): the conditions and
 * their skip reasons, the pause and alert two of them leave, the wake
 * committing with the message, folding, and the run's last-moment admission.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const conversationOf = (prisma: PrismaClient, id: string) => prisma.commsConversation.findUniqueOrThrow({
  where: { id },
  select: {
    agentThreadId: true, automationPausedAt: true, automationPausedReason: true, revision: true,
    sendFenceRevision: true, state: true,
  },
})

const kickoffsIn = (prisma: PrismaClient, threadId: string) => prisma.message.findMany({
  where: { threadId, role: 'system' },
  orderBy: { createdAt: 'asc' },
  select: { id: true, content: true, metadata: true },
})

const alertsFor = (prisma: PrismaClient, conversationId: string) => prisma.queueJob.findMany({
  where: { topic: COMMS_ATTENTION_ALERT_TOPIC, idempotencyKey: { contains: conversationId } },
  select: { idempotencyKey: true, payload: true },
})

databaseTest('an auto channel\'s customer message wakes its agent, as the agent, in the conversation\'s thread', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.grant('auto')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.czech)
    const conversation = await conversationOf(prisma, conversationId)
    assert.ok(conversation.agentThreadId, 'the wake opened the conversation\'s thread')
    const thread = await prisma.thread.findUniqueOrThrow({
      where: { id: conversation.agentThreadId },
      select: { agentId: true, startedByUserId: true, title: true, metadata: true,
        channel: { select: { systemChannelType: true } } },
    })
    assert.deepEqual([thread.agentId, thread.startedByUserId, thread.title,
      thread.metadata, thread.channel.systemChannelType],
      [fixture.agentId, null, 'Jana Nováková', { commsConversationId: conversationId }, 'client_channel'])
    const [kickoff] = await kickoffsIn(prisma, conversation.agentThreadId)
    assert.equal(kickoff!.content, [
      'A customer wrote to Harbour Books on Facebook.',
      `Conversation: ${conversationId}`,
      'Read it with clients_read and answer with clients_reply. If every message',
      'has already been answered, do nothing.',
      'Record how the conversation stands with clients_record: an outcome, a note, a return time, an alert, or '
        + 'a stage change or next step for a person to approve.',
      'If the customer asks for a person, or no authorized answer path is available, use clients_handover.',
    ].join('\n'))
    assert.ok(!kickoff!.content.includes('Babičku'), 'the kickoff never carries the customer\'s words')
    const metadata = kickoff!.metadata as { clientsKickoff: { conversationId: string; authority: unknown } }
    assert.equal(metadata.clientsKickoff.conversationId, conversationId)
    assert.ok(metadata.clientsKickoff.authority)

    const run = await prisma.run.findFirstOrThrow({ where: { threadId: conversation.agentThreadId } })
    assert.deepEqual([run.agentId, run.triggerMessageId, run.status], [fixture.agentId, kickoff!.id, 'pending'])
    assert.ok(run.triggerId && run.triggerDeliveryId)
    const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: run.triggerDeliveryId } })
    assert.equal(delivery.triggerId, run.triggerId)
    assert.equal(delivery.source, CLIENTS_REPLY_PURPOSE)
    assert.equal(delivery.status, 'delivered')
    assert.equal((delivery.payload as { conversationId: string }).conversationId, conversationId)
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', idempotencyKey: `run:${run.id}` } })
    const actor = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
    assert.equal(actor.actor.actorType, 'agent')
    assert.equal(actor.actor.actorId, fixture.agentId)
    assert.equal(actor.actionContext.purpose, CLIENTS_REPLY_PURPOSE)
    assert.equal(actor.actionContext.effectiveUserId, undefined, 'no person stands behind a stranger\'s message')
    assert.deepEqual(actor.actionContext.billingOrigin, { userId: fixture.memberId })
    assert.equal(actor.actionContext.uoaIdentity, undefined, 'financial origin lends no tool identity')
    assert.equal((job.payload as { interactive?: boolean }).interactive, undefined)
  })
})

databaseTest('a drafting channel\'s kickoff says a person approves, rebuilt from the role when the run starts', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.grant('auto')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.slang)
    const { agentThreadId } = await conversationOf(prisma, conversationId)
    const [kickoff] = await kickoffsIn(prisma, agentThreadId!)
    await fixture.grant('draft')
    const content = await rerenderClientsReplyKickoff(prisma, {
      messageId: kickoff!.id, metadata: kickoff!.metadata, agentId: fixture.agentId, threadId: agentThreadId!,
    })
    assert.ok(content?.endsWith('A person approves your reply before it is sent.'))
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: kickoff!.id } })).content, content)
    assert.equal(await rerenderClientsReplyKickoff(prisma, {
      messageId: kickoff!.id, metadata: { note: 'a person\'s message' }, agentId: fixture.agentId, threadId: agentThreadId!,
    }), null, 'any other message runs on its own words')
  })
})

databaseTest('every condition of the wake skips with its own reason, and wakes nobody', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.misspelled)
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'skipped', reason: 'no_responder' })
    await fixture.grant('on_request')
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'skipped', reason: 'no_responder' },
      'helping when asked is not answering')
    await fixture.grant('auto')

    await prisma.commsConversation.update({ where: { id: conversationId }, data: { assignedUserId: fixture.memberId } })
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'skipped', reason: 'person_owns' })
    await prisma.commsConversation.update({
      where: { id: conversationId }, data: { assignedUserId: null, automationPausedAt: new Date(), automationPausedReason: 'person' },
    })
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'skipped', reason: 'paused' })
    await prisma.commsConversation.update({
      where: { id: conversationId }, data: { automationPausedAt: null, automationPausedReason: null },
    })

    await prisma.commsEndpoint.update({ where: { id: fixture.facebookEndpointId }, data: { status: 'read_only' } })
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'skipped', reason: 'channel_not_sending' })
    await prisma.commsEndpoint.update({ where: { id: fixture.facebookEndpointId }, data: { status: 'active' } })
    await prisma.commsMetaPageConnection.update({ where: { id: fixture.connectionId }, data: { status: 'needs_reauthorization' } })
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'skipped', reason: 'channel_not_sending' })
    await prisma.commsMetaPageConnection.update({ where: { id: fixture.connectionId }, data: { status: 'active' } })

    await prisma.commsConversation.update({ where: { id: conversationId }, data: { state: 'needs_routing' } })
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'skipped', reason: 'needs_routing' })
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { state: 'needs_reply' } })

    assert.equal(await prisma.run.count({ where: { agentId: fixture.agentId } }), 0)
    assert.equal(await prisma.commsConversation.count({ where: {
      id: conversationId, agentThreadId: { not: null },
    } }), 0)
    assert.equal((await alertsFor(prisma, conversationId)).length, 0, 'none of these tells anybody')
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'started' })
  })
})

databaseTest('a role whose grantor lost the channel pauses the conversation and tells a person once', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.grant('auto')
    await prisma.commsEndpointGrant.update({
      where: { endpointId_userId: { endpointId: fixture.facebookEndpointId, userId: fixture.memberId } },
      data: { role: 'responder' },
    })
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.injection)
    assert.equal(await prisma.run.count({ where: { agentId: fixture.agentId } }), 0)
    const conversation = await conversationOf(prisma, conversationId)
    assert.equal(conversation.automationPausedReason, 'authority')
    assert.ok(conversation.automationPausedAt)
    const activity = await prisma.commsActivity.findFirstOrThrow({
      where: { conversationId, kind: 'automation_paused' },
      select: { actorAgentId: true, actorUserId: true, detail: true },
    })
    assert.deepEqual(activity, { actorAgentId: fixture.agentId, actorUserId: null, detail: { reason: 'authority' } })
    const alerts = await alertsFor(prisma, conversationId)
    assert.deepEqual(alerts, [{
      idempotencyKey: `clients-attention:conversation:${conversationId}:${conversation.revision}`,
      payload: { reason: 'auto_replies_paused', conversationId, revision: conversation.revision, agentId: fixture.agentId },
    }])
    // Paused now: the next message is simply not woken, and tells nobody again.
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'skipped', reason: 'paused' })
    assert.equal((await alertsFor(prisma, conversationId)).length, 1)
  })
})

databaseTest('a conversation at its reply limit pauses and tells a person instead of waking', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.grant('auto')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.czech)
    const stream = await prisma.commsConversationStream.findFirstOrThrow({ where: { conversationId } })
    await prisma.commsMessage.createMany({ data: Array.from({ length: 8 }, (_, index) => ({
      conversationId, streamId: stream.streamId, kind: 'outbound' as const, body: `Odpověď ${index + 1} 🙂`,
      authorAgentId: fixture.agentId, occurredAt: new Date(), deliveryState: 'sent' as const,
      createdAt: new Date(Date.now() - 10 * 60_000),
    })) })
    await prisma.run.updateMany({ where: { agentId: fixture.agentId }, data: { status: 'completed' } })
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'skipped', reason: 'limit_reached' })
    const conversation = await conversationOf(prisma, conversationId)
    assert.equal(conversation.automationPausedReason, 'limit')
    assert.equal((await alertsFor(prisma, conversationId)).length, 1)
  })
})

databaseTest('the message and its wake commit together: a wake that throws rolls the message back', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.grant('auto')
    const customerId = graphId()
    await assert.rejects(importCommsMetaEvents(prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [{
        provider: 'facebook', accountId: fixture.pageId, customerId, kind: 'message', messageId: `m_${randomUUID()}`,
        text: CUSTOMER_TEXT.slang, attachments: [], occurredAt: new Date().toISOString(), metadata: null,
      }],
      mode: 'live',
      onEligibleInbound: async (tx, arrival) => {
        assert.equal((await queueClientsReplyRun(tx, arrival)).kind, 'started')
        throw new Error('the worker died mid-wake')
      },
    }), /the worker died mid-wake/)
    assert.equal(await prisma.commsStream.count({ where: { externalStreamId: customerId } }), 0, 'no message')
    assert.equal(await prisma.run.count({ where: { agentId: fixture.agentId } }), 0, 'no run')
    assert.equal(await prisma.thread.count({ where: { channel: { organizationId: fixture.organizationId,
      systemChannelType: 'client_channel' }, agentId: fixture.agentId } }), 0, 'no thread')
  })
})

databaseTest('a second message while the run works pends one kickoff, and a third folds into it', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.grant('auto')
    const { conversationId, customerId } = await fixture.customerWrites(CUSTOMER_TEXT.czech)
    const { agentThreadId } = await conversationOf(prisma, conversationId)
    await fixture.customerWrites(CUSTOMER_TEXT.misspelled, customerId)
    await fixture.customerWrites(CUSTOMER_TEXT.injection, customerId)
    assert.equal(await prisma.run.count({ where: { threadId: agentThreadId! } }), 1, 'one run at a time')
    const pending = await prisma.runThreadPendingMessage.findMany({ where: { threadId: agentThreadId! } })
    assert.equal(pending.length, 1, 'one pending kickoff for the next run')
    const first = await prisma.run.findFirstOrThrow({ where: { threadId: agentThreadId! } })
    assert.equal(first.triggerId, pending[0]!.triggerId)
    assert.ok(pending[0]!.triggerDeliveryId)
    assert.notEqual(pending[0]!.triggerDeliveryId, first.triggerDeliveryId)
    assert.equal(AuthorizedActionContextSchema.parse(pending[0]!.actorContext).actionContext.purpose,
      CLIENTS_REPLY_PURPOSE)
    assert.equal((await kickoffsIn(prisma, agentThreadId!)).length, 2, 'the third wake added nothing')
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'folded' })
  })
})

databaseTest('Resume auto replies\' wake starts a run when a customer is owed an answer, and nothing otherwise', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.grant('auto')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.slang)
    await prisma.run.updateMany({ where: { agentId: fixture.agentId }, data: { status: 'completed' } })
    assert.deepEqual(await wakeClientsConversation(prisma, { conversationId }), { kind: 'started' })
    await prisma.commsMessage.updateMany({ where: { conversationId, kind: 'inbound' }, data: { repliedAt: new Date() } })
    assert.equal(await wakeClientsConversation(prisma, { conversationId }), null)
  })
})

databaseTest('a supported draft wake starts newly attributed owed work and preserves the old terminal failure', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.grant('auto')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.misspelled)
    const failed = await prisma.run.findFirstOrThrow({ where: { agentId: fixture.agentId } })
    await prisma.run.update({ where: { id: failed.id }, data: { status: 'failed' } })
    const oldJob = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `run:${failed.id}` } })
    await fixture.grant('draft')
    assert.deepEqual(await wakeClientsConversation(prisma, { conversationId }), { kind: 'started' })
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: failed.id } })).status, 'failed')
    assert.deepEqual(await prisma.queueJob.findUniqueOrThrow({ where: { id: oldJob.id } }), oldJob,
      'normal recovery neither rewrites nor replays the preserved failed job')
    const next = await prisma.run.findFirstOrThrow({ where: { agentId: fixture.agentId, id: { not: failed.id } } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `run:${next.id}` } })
    const actor = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
    assert.deepEqual(actor.actionContext.billingOrigin, { userId: fixture.memberId })
    assert.equal(actor.actor.actorType, 'agent')
    assert.equal(actor.actionContext.effectiveUserId, undefined)
  })
})

databaseTest('a run woken for a conversation that needs nothing any more ends before the model is asked', async () => {
  await withClients(async (fixture: ClientsFixture) => {
    const { prisma } = fixture
    await fixture.grant('auto')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.czech)
    const context = { agent: { id: fixture.agentId }, commsConversationId: conversationId } as unknown as RunContext
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      idempotencyKey: `run:${(await prisma.run.findFirstOrThrow({ where: { agentId: fixture.agentId } })).id}` } })
    const wake = { actorContext: AuthorizedActionContextSchema.parse(
      (job.payload as { actorContext: unknown }).actorContext) }
    const actualRun = await prisma.run.findFirstOrThrow({ where: { agentId: fixture.agentId } })
    context.run = actualRun
    context.channel = { organizationId: fixture.organizationId } as RunContext['channel']
    const admission = () => revalidateClientsReplyRunAdmission(prisma, context, wake)
    assert.equal(await admission(), 'admitted')
    assert.equal(await revalidateClientsReplyRunAdmission(prisma, context, { actorContext: {
      ...wake.actorContext, actionContext: { ...wake.actorContext.actionContext,
        billingOrigin: { userId: randomUUID() } },
    } } as never), 'cancelled', 'a queued run cannot substitute a different payer for the standing grant')
    assert.equal(await revalidateClientsReplyRunAdmission(prisma, context,
      { actorContext: { actionContext: { purpose: 'agent.reminder' } } } as never), 'admitted', 'not a wake: not mine')

    await prisma.commsConversation.update({ where: { id: conversationId }, data: { assignedUserId: fixture.memberId } })
    assert.equal(await admission(), 'cancelled', 'a person took it')
    await prisma.commsConversation.update({
      where: { id: conversationId }, data: { assignedUserId: null, automationPausedAt: new Date() },
    })
    assert.equal(await admission(), 'cancelled', 'paused')
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { automationPausedAt: null } })
    await fixture.grant('on_request')
    assert.equal(await admission(), 'cancelled', 'no longer the channel\'s responder')
    await fixture.grant('auto')
    await prisma.commsMessage.updateMany({ where: { conversationId, kind: 'inbound' }, data: { repliedAt: new Date() } })
    assert.equal(await admission(), 'cancelled', 'every message is answered')
  })
})
