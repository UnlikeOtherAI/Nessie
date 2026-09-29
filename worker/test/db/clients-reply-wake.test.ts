import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  AuthorizedActionContextSchema,
  CLIENTS_REPLY_PURPOSE,
  COMMS_ATTENTION_ALERT_TOPIC,
  InternalEventDeliveryPayloadSchema,
} from '@nessie/schemas'
import { importCommsMetaEvents } from '@nessie/team-admin'

import { fireClientsCustomerMessage, wakeClientsConversation } from '../../src/control/clients-customer-message-fire.js'
import { rerenderInternalEventKickoff } from '../../src/control/internal-event-wake.js'
import { revalidateInternalEventRunAdmission } from '../../src/run/execute/internal-event-run-setup.js'
import { CUSTOMER_TEXT, wakeOutcomeOf, withClients, type ClientsFixture } from './clients-fixture.js'
import { graphId } from './comms-meta-fixture.js'

/*
 * A customer's message fires `clients.customer_message` and wakes the
 * channel's responding agent (docs/plans/2026-09-28-comms/event-triggers.md
 * §7): no trigger writes nothing, every recheck condition skips with its own
 * reason, lost authority stops the trigger instead of pausing the
 * conversation, the wake commits with the message, a waiting kickoff folds,
 * a subject's wake limit holds, and the run's last-moment admission.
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

const deliveriesOf = (prisma: PrismaClient, triggerId: string) => prisma.agentTriggerDelivery.findMany({
  where: { triggerId },
  orderBy: { createdAt: 'asc' },
  select: { id: true, status: true, errorMessage: true, payload: true, subjectKey: true },
})

const finishRuns = (fixture: ClientsFixture) => fixture.prisma.run.updateMany({
  where: { agentId: fixture.agentId }, data: { status: 'completed' },
})

databaseTest('an automatic channel\'s customer message wakes its agent, as the agent, in the conversation\'s thread', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const installed = await fixture.install('automatic')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.czech)
    const conversation = await conversationOf(prisma, conversationId)
    assert.ok(conversation.agentThreadId, 'the wake opened the conversation\'s thread')
    const thread = await prisma.thread.findUniqueOrThrow({
      where: { id: conversation.agentThreadId },
      select: { agentId: true, startedByUserId: true, title: true, metadata: true,
        channel: { select: { systemChannelType: true } } },
    })
    assert.deepEqual([thread.agentId, thread.startedByUserId, thread.title, thread.metadata, thread.channel.systemChannelType],
      [fixture.agentId, null, 'Jana Nováková', { commsConversationId: conversationId }, 'client_channel'])
    const [kickoff] = await kickoffsIn(prisma, conversation.agentThreadId)
    assert.equal(kickoff!.content, [
      'A customer wrote to Harbour Books on Facebook.',
      `Conversation: ${conversationId}`,
      'Read it with clients_read and answer with clients_reply. If every message',
      'has already been answered, do nothing. If you cannot help, or the customer',
      'asks for a person, call clients_handover with a short reason.',
    ].join('\n'))
    assert.ok(!kickoff!.content.includes('Babičku'), 'the kickoff never carries the customer\'s words')
    const metadata = kickoff!.metadata as { internalEventKickoff: { triggerId: string; subjectKey: string; event: string } }
    assert.deepEqual(
      [metadata.internalEventKickoff.triggerId, metadata.internalEventKickoff.event, metadata.internalEventKickoff.subjectKey],
      [installed.triggerId, 'clients.customer_message', conversationId],
    )

    const run = await prisma.run.findFirstOrThrow({ where: { threadId: conversation.agentThreadId } })
    assert.deepEqual([run.agentId, run.triggerMessageId, run.status, run.triggerId],
      [fixture.agentId, kickoff!.id, 'pending', installed.triggerId])
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', idempotencyKey: `run:${run.id}` } })
    const actor = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
    assert.equal(actor.actor.actorType, 'agent')
    assert.equal(actor.actor.actorId, fixture.agentId)
    assert.equal(actor.actionContext.purpose, CLIENTS_REPLY_PURPOSE)
    assert.equal(actor.actionContext.effectiveUserId, undefined, 'no person stands behind a stranger\'s message')
    assert.ok(actor.actionContext.internalEventDeliveryId)
    assert.equal((job.payload as { interactive?: boolean }).interactive, undefined)

    const [delivery] = await deliveriesOf(prisma, installed.triggerId)
    const envelope = InternalEventDeliveryPayloadSchema.parse(delivery!.payload)
    assert.deepEqual([delivery!.status, envelope.outcome, delivery!.subjectKey], ['delivered', 'started', conversationId])
    assert.equal(JSON.stringify(delivery!.payload).includes('Babičku'), false, 'the delivery holds metadata only')
  })
})

databaseTest('a suggesting channel\'s kickoff says a person approves, rebuilt from the trigger when the run starts', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.install('automatic')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.slang)
    const { agentThreadId } = await conversationOf(prisma, conversationId)
    const [kickoff] = await kickoffsIn(prisma, agentThreadId!)
    await fixture.install('suggest', { instructions: { general: 'Odpovídej česky a stručně.' } })
    const content = await rerenderInternalEventKickoff(prisma, {
      messageId: kickoff!.id, metadata: kickoff!.metadata, agentId: fixture.agentId, threadId: agentThreadId!,
    })
    assert.ok(content?.includes('A person approves your reply before it is sent.'))
    assert.ok(content?.endsWith('Instructions from the people who look after this channel:\nOdpovídej česky a stručně.'))
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: kickoff!.id } })).content, content)
    assert.equal(await rerenderInternalEventKickoff(prisma, {
      messageId: kickoff!.id, metadata: { note: 'a person\'s message' }, agentId: fixture.agentId, threadId: agentThreadId!,
    }), null, 'any other message runs on its own words')
  })
})

databaseTest('with no trigger nothing is written; every recheck condition skips with its own reason and wakes nobody', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.misspelled)
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'no_trigger' })
    assert.equal(await prisma.agentTriggerDelivery.count({ where: { trigger: { agentId: fixture.agentId } } }), 0)
    const installed = await fixture.install('automatic')
    await fixture.stop()
    assert.deepEqual(await fixture.wake(conversationId), { kind: 'no_trigger' }, 'a stopped agent answers nothing')
    await fixture.install('automatic')

    const skipped = async (reason: string) => {
      const outcome = await fixture.wake(conversationId)
      assert.equal(outcome.kind, 'skipped', JSON.stringify(outcome))
      assert.equal(outcome.kind === 'skipped' ? outcome.reason : null, reason)
    }
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { assignedUserId: fixture.memberId } })
    await skipped('person_owns')
    await prisma.commsConversation.update({
      where: { id: conversationId }, data: { assignedUserId: null, automationPausedAt: new Date(), automationPausedReason: 'person' },
    })
    await skipped('paused')
    await prisma.commsConversation.update({
      where: { id: conversationId }, data: { automationPausedAt: null, automationPausedReason: null },
    })

    await prisma.commsEndpoint.update({ where: { id: fixture.facebookEndpointId }, data: { status: 'read_only' } })
    await skipped('channel_not_sending')
    await prisma.commsEndpoint.update({ where: { id: fixture.facebookEndpointId }, data: { status: 'active' } })
    await prisma.commsMetaPageConnection.update({ where: { id: fixture.connectionId }, data: { status: 'needs_reauthorization' } })
    await skipped('channel_not_sending')
    await prisma.commsMetaPageConnection.update({ where: { id: fixture.connectionId }, data: { status: 'active' } })

    await prisma.commsConversation.update({ where: { id: conversationId }, data: { state: 'needs_routing' } })
    await skipped('needs_routing')
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { state: 'needs_reply' } })

    assert.equal(await prisma.run.count({ where: { agentId: fixture.agentId } }), 0)
    assert.equal(await prisma.commsConversation.count({ where: { id: conversationId, agentThreadId: { not: null } } }), 0)
    assert.equal((await alertsFor(prisma, conversationId)).length, 0, 'none of these tells anybody')
    const skips = (await deliveriesOf(prisma, installed.triggerId)).filter((row) => row.status === 'skipped')
    assert.deepEqual(skips.map((row) => row.errorMessage),
      ['person_owns', 'paused', 'channel_not_sending', 'channel_not_sending', 'needs_routing'])
    assert.equal((await fixture.wake(conversationId)).kind, 'started')
  })
})

databaseTest('an installer who lost the channel stops the trigger once, tells its managers, and leaves the conversation', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    // Zoe manages the channel too; Dana chose the agent, then lost both her
    // grant and her organisation role.
    const zoe = await prisma.user.create({ data: { email: `zoe-${randomUUID()}@example.test`, displayName: 'Zoe Manager' } })
    try {
      await prisma.organizationMember.create({ data: { organizationId: fixture.organizationId, userId: zoe.id, role: 'member' } })
      await prisma.commsEndpointGrant.create({
        data: { endpointId: fixture.facebookEndpointId, userId: zoe.id, role: 'manager', grantedByUserId: fixture.memberId },
      })
      const installed = await fixture.install('automatic')
      await prisma.commsEndpointGrant.update({
        where: { endpointId_userId: { endpointId: fixture.facebookEndpointId, userId: fixture.memberId } },
        data: { role: 'responder' },
      })
      await prisma.organizationMember.update({
        where: { organizationId_userId: { organizationId: fixture.organizationId, userId: fixture.memberId } },
        data: { role: 'member' },
      })
      const { conversationId, customerId } = await fixture.customerWrites(CUSTOMER_TEXT.injection)
      assert.equal(await prisma.run.count({ where: { agentId: fixture.agentId } }), 0, 'nothing woke')
      const trigger = await fixture.triggerOf()
      assert.deepEqual([trigger?.enabled, trigger?.status, trigger?.healthReason, trigger?.healthRevision],
        [false, 'error', 'internal_event_authority_lost', 1])
      const [skip] = await deliveriesOf(prisma, installed.triggerId)
      assert.deepEqual([skip!.status, skip!.errorMessage], ['skipped', 'internal_event_authority_lost'])
      const conversation = await conversationOf(prisma, conversationId)
      assert.equal(conversation.automationPausedAt, null, 'the conversation is left as it was')
      assert.equal((await alertsFor(prisma, conversationId)).length, 0, 'no clients_attention for authority')
      const healthJobs = await prisma.queueJob.findMany({
        where: { topic: 'trigger.health-alert', idempotencyKey: { contains: installed.triggerId } },
        select: { payload: true },
      })
      assert.equal(healthJobs.length, 1, 'one transition, one alert job')

      // The next message finds no live trigger: nothing is written, nobody told again.
      await fixture.customerWrites(CUSTOMER_TEXT.slang, customerId)
      assert.equal((await deliveriesOf(prisma, installed.triggerId)).length, 1)
      assert.equal(await prisma.queueJob.count({
        where: { topic: 'trigger.health-alert', idempotencyKey: { contains: installed.triggerId } },
      }), 1)

      const { handleTriggerHealthAlert } = await import('../../src/control/trigger-health-dispatch.js')
      await handleTriggerHealthAlert({ prisma, encryptionKeyRing: { activeVersion: 'ci-test', keys: { 'ci-test': 'x' } } },
        healthJobs[0]!.payload as never)
      const alerts = await prisma.userAlert.findMany({
        where: { triggerId: installed.triggerId }, select: { userId: true, kind: true, commsEndpointId: true },
      })
      assert.deepEqual(alerts, [{ userId: zoe.id, kind: 'trigger_health', commsEndpointId: fixture.facebookEndpointId }],
        'told: the channel\'s live manager, with the channel on the row')
    } finally {
      await prisma.userAlert.deleteMany({ where: { userId: zoe.id } })
      await prisma.commsEndpointGrant.deleteMany({ where: { userId: zoe.id } })
      await prisma.organizationMember.deleteMany({ where: { userId: zoe.id } })
      await prisma.user.delete({ where: { id: zoe.id } })
    }
  })
})

databaseTest('a conversation at its reply limit pauses and tells a person instead of waking', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.install('automatic')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.czech)
    const stream = await prisma.commsConversationStream.findFirstOrThrow({ where: { conversationId } })
    await prisma.commsMessage.createMany({ data: Array.from({ length: 8 }, (_, index) => ({
      conversationId, streamId: stream.streamId, kind: 'outbound' as const, body: `Odpověď ${index + 1} 🙂`,
      authorAgentId: fixture.agentId, occurredAt: new Date(), deliveryState: 'sent' as const,
      createdAt: new Date(Date.now() - 10 * 60_000),
    })) })
    await finishRuns(fixture)
    const outcome = await fixture.wake(conversationId)
    assert.deepEqual([outcome.kind, outcome.kind === 'skipped' ? outcome.reason : null], ['skipped', 'limit_reached'])
    const conversation = await conversationOf(prisma, conversationId)
    assert.equal(conversation.automationPausedReason, 'limit')
    assert.equal((await alertsFor(prisma, conversationId)).length, 1)
  })
})

databaseTest('a conversation\'s thirteenth wake in an hour is skipped by the subject\'s wake limit', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const installed = await fixture.install('automatic')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.czech)
    // Ten more wakes that each cost a run, as the partial index counts them.
    await prisma.agentTriggerDelivery.createMany({ data: Array.from({ length: 10 }, () => ({
      triggerId: installed.triggerId, dedupeKey: `ie:clients.customer_message:earlier:${randomUUID()}`,
      status: 'delivered' as const, source: 'internal_event', subjectKey: conversationId,
      payload: { event: 'clients.customer_message', subjectKey: conversationId, outcome: 'started',
        summary: { conversationId, endpointId: fixture.facebookEndpointId, messageId: randomUUID() }, threadId: randomUUID() },
    })) })
    await finishRuns(fixture)
    assert.equal((await fixture.wake(conversationId)).kind, 'started', 'the twelfth wake runs')
    await finishRuns(fixture)
    const thirteenth = await fixture.wake(conversationId)
    assert.deepEqual([thirteenth.kind, thirteenth.kind === 'skipped' ? thirteenth.reason : null], ['skipped', 'wake_limit'])
    assert.equal(await prisma.run.count({ where: { agentId: fixture.agentId } }), 2, 'the thirteenth started no run')
  })
})

databaseTest('the message and its wake commit together: a wake that throws rolls the message back', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const installed = await fixture.install('automatic')
    const customerId = graphId()
    await assert.rejects(importCommsMetaEvents(prisma, {
      endpointId: fixture.facebookEndpointId,
      events: [{
        provider: 'facebook', accountId: fixture.pageId, customerId, kind: 'message', messageId: `m_${randomUUID()}`,
        text: CUSTOMER_TEXT.slang, attachments: [], occurredAt: new Date().toISOString(), metadata: null,
      }],
      mode: 'live',
      onEligibleInbound: async (tx, arrival) => {
        assert.equal(wakeOutcomeOf(await fireClientsCustomerMessage(tx, arrival)).kind, 'started')
        throw new Error('the worker died mid-wake')
      },
    }), /the worker died mid-wake/)
    assert.equal(await prisma.commsStream.count({ where: { externalStreamId: customerId } }), 0, 'no message')
    assert.equal(await prisma.run.count({ where: { agentId: fixture.agentId } }), 0, 'no run')
    assert.equal(await prisma.agentTriggerDelivery.count({ where: { triggerId: installed.triggerId } }), 0, 'no delivery')
    assert.equal(await prisma.thread.count({ where: { channel: { organizationId: fixture.organizationId,
      systemChannelType: 'client_channel' }, agentId: fixture.agentId } }), 0, 'no thread')
  })
})

databaseTest('a second message while the run works pends one kickoff, and a third folds into it', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.install('automatic')
    const { conversationId, customerId } = await fixture.customerWrites(CUSTOMER_TEXT.czech)
    const { agentThreadId } = await conversationOf(prisma, conversationId)
    await fixture.customerWrites(CUSTOMER_TEXT.misspelled, customerId)
    await fixture.customerWrites(CUSTOMER_TEXT.injection, customerId)
    assert.equal(await prisma.run.count({ where: { threadId: agentThreadId! } }), 1, 'one run at a time')
    const pending = await prisma.runThreadPendingMessage.findMany({ where: { threadId: agentThreadId! } })
    assert.equal(pending.length, 1, 'one pending kickoff for the next run')
    assert.equal(AuthorizedActionContextSchema.parse(pending[0]!.actorContext).actionContext.purpose, CLIENTS_REPLY_PURPOSE)
    const kickoffs = await kickoffsIn(prisma, agentThreadId!)
    assert.equal(kickoffs.length, 2, 'the third wake added no message')
    const folded = kickoffs[1]!.metadata as { internalEventKickoff: { events: unknown[] } }
    assert.equal(folded.internalEventKickoff.events.length, 2, 'the waiting kickoff holds both')
    assert.equal((await fixture.wake(conversationId)).kind, 'folded')
  })
})

databaseTest('Resume auto replies\' wake starts a run when a customer is owed an answer, even after a skipped arrival', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    await fixture.install('automatic')
    const { conversationId, customerId } = await fixture.customerWrites(CUSTOMER_TEXT.slang)
    await finishRuns(fixture)
    // A person held it when the next message arrived: that arrival was skipped.
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { assignedUserId: fixture.memberId } })
    await fixture.customerWrites(CUSTOMER_TEXT.misspelled, customerId)
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { assignedUserId: null, revision: { increment: 1 } } })
    const resumed = await wakeClientsConversation(prisma, { conversationId })
    assert.equal(resumed ? wakeOutcomeOf(resumed).kind : null, 'started', 'not a duplicate of the skipped arrival')
    await prisma.commsMessage.updateMany({ where: { conversationId, kind: 'inbound' }, data: { repliedAt: new Date() } })
    assert.equal(await wakeClientsConversation(prisma, { conversationId }), null)
  })
})

databaseTest('a run woken for a conversation that needs nothing any more ends before the model is asked', async () => {
  await withClients(async (fixture: ClientsFixture) => {
    const { prisma } = fixture
    const installed = await fixture.install('automatic')
    const { conversationId } = await fixture.customerWrites(CUSTOMER_TEXT.czech)
    const run = await prisma.run.findFirstOrThrow({ where: { agentId: fixture.agentId } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', idempotencyKey: `run:${run.id}` } })
    const actorContext = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
    const context = { agent: { id: fixture.agentId }, run: { threadId: run.threadId } }
    const admission = () => revalidateInternalEventRunAdmission(prisma, context, {
      actorContext, messageId: run.triggerMessageId!,
    })
    assert.equal(await admission(), 'admitted')

    await prisma.commsConversation.update({ where: { id: conversationId }, data: { assignedUserId: fixture.memberId } })
    assert.equal(await admission(), 'cancelled', 'a person took it')
    await prisma.commsConversation.update({
      where: { id: conversationId }, data: { assignedUserId: null, automationPausedAt: new Date() },
    })
    assert.equal(await admission(), 'cancelled', 'paused')
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { automationPausedAt: null } })
    await fixture.stop()
    assert.equal(await admission(), 'cancelled', 'no longer the channel\'s responding agent')
    await fixture.install('automatic')
    await prisma.commsMessage.updateMany({ where: { conversationId, kind: 'inbound' }, data: { repliedAt: new Date() } })
    assert.equal(await admission(), 'cancelled', 'every message is answered')
    const [delivery] = await deliveriesOf(prisma, installed.triggerId)
    assert.equal(delivery!.errorMessage, 'no_longer_owed', 'the delivery says why the run did nothing')
  })
})
