import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { BUILTIN_TOOL_DEFINITIONS, BUILTIN_TOOL_IDS } from '@nessie/runtime'

import {
  AuthorizedActionContextSchema, CLIENTS_REPLY_PURPOSE, CLIENTS_SERVICE_PURPOSE, CLIENTS_SERVICE_RESULT_TOOL_ID,
  COMMS_AGENT_WAKE_TOPIC, COMMS_ATTENTION_ALERT_TOPIC, CommsAttentionAlertJobPayloadSchema,
  type CommsServiceCapability,
} from '@nessie/schemas'
import { prepareCommsServiceReplyAuthority, settleCommsServiceApprovalDeclined } from '@nessie/team-admin'

import { wakeClientsConversation } from '../../src/control/clients-reply-run.js'
import { writeCommsAttentionAlerts } from '../../src/control/comms-attention-alerts.js'
import { rerenderClientsReplyKickoff } from '../../src/control/clients-reply-kickoff.js'
import { startClientsServiceRequest } from '../../src/control/clients-service-start.js'
import { revalidateUnattendedTriggerRunAdmission } from '../../src/run/execute/scheduled-trigger-admission.js'
import { checkSponsoredChild } from '../../test-harness/nested-sponsored-start.js'
import { clientsServiceRunRefusal } from '../../src/run/execute/clients-service-confinement.js'
import {
  CLIENTS_SERVICE_CHANGED, CLIENTS_SERVICE_ENDED, CLIENTS_SERVICE_RUN_REFUSAL, settleClientsServiceRunEnd,
} from '../../src/run/execute/clients-service-setup.js'
import { runClientsServiceResultTool } from '../../src/run/pa-tools/clients-service-result.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { authorizeToolExecution } from '../../src/run/execute/tool-authorization.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { CUSTOMER_TEXT, withClients, type ClientsFixture } from './clients-fixture.js'

/*
 * A customer service request's run (docs/standards/clients-services.md → "The
 * service run"): the start under the saved grant or the approver, in a thread
 * of the request's own; the run's refusals by name; the result's note and
 * reply wake exactly once; the fresh wake's released reply; and every way a
 * request ends without a result — revision, the grantor losing the channel,
 * Cancel and expiry, needs_person, the bound — handing the conversation over.
 */

const databaseTest = process.env.DATABASE_URL ? test : test.skip

const BROWSER: CommsServiceCapability = { kind: 'team_browser', origins: ['https://booking.example.com'] }

type Setup = { conversationId: string; serviceId: string; requestId: string }

/** A service on the Facebook channel and one customer's request for it, as the request writer leaves them. */
const requestFor = async (
  fixture: ClientsFixture,
  input: { text: string; approval?: 'ask' | 'automatic'; capability?: CommsServiceCapability },
): Promise<Setup> => {
  const { prisma } = fixture
  // The customer writes before the agent is added, so intake's own wake leaves the thread free.
  const { conversationId } = await fixture.customerWrites(input.text)
  await fixture.grant('auto')
  const inbound = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId, kind: 'inbound' },
    select: { id: true, streamId: true, stream: { select: { customerAddress: true } } } })
  const service = await prisma.commsEndpointService.create({ data: {
    organizationId: fixture.organizationId, teamId: fixture.teamId, endpointId: fixture.facebookEndpointId,
    name: `Book a table ${randomUUID().slice(0, 6)}`, procedure: 'Open the booking page, pick the date, book.',
    fields: [{ name: 'date', type: 'date', required: true }, { name: 'guests', type: 'integer', required: true }],
    capability: input.capability ?? BROWSER, effect: 'act', identity: 'sender',
    approval: input.approval ?? 'automatic', limits: {}, grantedByUserId: fixture.memberId,
  } })
  const approval = input.approval === 'ask' ? await prisma.approvalRequest.create({ data: {
    organizationId: fixture.organizationId, agentId: fixture.agentId, requesterId: fixture.agentId,
    action: 'clients.service.run', reason: 'A customer asked to book a table.', continuationToken: randomUUID(),
    expiresAt: new Date(Date.now() + 30 * 60 * 1000), context: { serviceId: service.id },
  } }) : null
  const request = await prisma.commsServiceRequest.create({ data: {
    organizationId: fixture.organizationId, teamId: fixture.teamId, endpointId: fixture.facebookEndpointId,
    serviceId: service.id, serviceRevision: service.revision, conversationId, inboundMessageId: inbound.id,
    streamId: inbound.streamId!, agentId: fixture.agentId, customerAddress: inbound.stream!.customerAddress,
    input: { date: '2026-11-07', guests: 4 }, status: approval ? 'awaiting_approval' : 'proposed',
    approvalRequestId: approval?.id ?? null,
  } })
  return { conversationId, serviceId: service.id, requestId: request.id }
}

const serviceRun = (fixture: ClientsFixture, requestId: string, runId: string) => ({
  context: { run: { id: runId }, agent: { id: fixture.agentId } } as never,
  actorContext: { actionContext: { purpose: CLIENTS_SERVICE_PURPOSE, clientsServiceRequestId: requestId } },
})

const resultContext = (fixture: ClientsFixture, requestId: string, runId: string) => {
  const base = fixture.toolContext({ runId })
  return { ...base, actorContext: { ...base.actorContext, actionContext: {
    ...base.actorContext.actionContext, purpose: CLIENTS_SERVICE_PURPOSE, clientsServiceRequestId: requestId } } }
}

const cleanQueue = (fixture: ClientsFixture, requestId: string) =>
  fixture.prisma.queueJob.deleteMany({ where: { idempotencyKey: { contains: requestId } } })

databaseTest('a grant start runs the service as the agent for its grantor, in a thread of the request\'s own',
  async () => {
    await withClients(async (fixture) => {
      const { prisma } = fixture
      const setup = await requestFor(fixture, { text: CUSTOMER_TEXT.czech })
      assert.equal(await startClientsServiceRequest(prisma, { requestId: setup.requestId, startedBy: 'grant' }),
        'started')
      const request = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
      assert.equal(request.status, 'running')
      assert.ok(request.runId)
      const run = await prisma.run.findUniqueOrThrow({ where: { id: request.runId },
        select: { id: true, threadId: true, triggerMessageId: true, triggerId: true, triggerDeliveryId: true,
          thread: { select: { agentId: true, metadata: true,
            channel: { select: { systemChannelType: true, id: true, organizationId: true } },
          } },
        } })
      assert.deepEqual([run.thread.agentId, run.thread.metadata, run.thread.channel.systemChannelType],
        [fixture.agentId, { clientsServiceRequestId: setup.requestId }, 'client_channel'])
      const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: run.triggerMessageId! } })
      assert.match(kickoff.content, /Open the booking page, pick the date, book\./)
      assert.match(kickoff.content, /\{"date":"2026-11-07","guests":4\}/)
      assert.match(kickoff.content, /https:\/\/booking\.example\.com/)
      assert.ok(!kickoff.content.includes('Babičku'), 'the customer\'s words never reach the service run')
      const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', idempotencyKey: `run:${request.runId}` } })
      const actor = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
      assert.deepEqual([actor.actor.actorType, actor.actor.actorId, actor.actionContext.purpose,
        actor.actionContext.effectiveUserId, actor.actionContext.clientsServiceRequestId],
      ['agent', fixture.agentId, CLIENTS_SERVICE_PURPOSE, fixture.memberId, setup.requestId])
      const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: run.triggerDeliveryId! } })
      assert.equal(delivery.source, CLIENTS_SERVICE_PURPOSE)
      assert.deepEqual(delivery.payload, { endpointId: fixture.facebookEndpointId, serviceRequestId: setup.requestId,
        startedBy: 'grant', actorId: fixture.memberId, organizationId: fixture.organizationId,
        teamId: fixture.teamId, uoaSubject: null })
      const context = { run, agent: { id: fixture.agentId }, channel: run.thread.channel }
      const admit = (acting = actor) => revalidateUnattendedTriggerRunAdmission(prisma, context, acting)
      assert.equal(await admit(), 'admitted')
      const denied = await checkSponsoredChild(prisma, run, {
        ...fixture, subject: fixture.memberId, root: delivery.id,
      })
      assert.equal(await admit({ ...actor, actionContext: { ...actor.actionContext,
        effectiveUserId: randomUUID() as NonNullable<typeof actor.actionContext.effectiveUserId> } }), 'cancelled')
      const activity = await prisma.commsActivity.findFirstOrThrow({ where: { conversationId: setup.conversationId,
        kind: 'service_request' } })
      assert.deepEqual(activity.detail, { requestId: setup.requestId, serviceId: setup.serviceId, status: 'running' })
      assert.equal(await startClientsServiceRequest(prisma, { requestId: setup.requestId, startedBy: 'grant' }),
        'skipped', 'a redelivered start does nothing')
      await prisma.commsEndpointGrant.delete({ where: {
        endpointId_userId: { endpointId: fixture.facebookEndpointId, userId: fixture.memberId },
      } })
      assert.equal(await admit(), 'cancelled')
      await denied(/authorize it again/)
      await cleanQueue(fixture, setup.requestId)
    })
  })

databaseTest('the run refuses by name what its service does not hold, never by a count or a duration', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const setup = await requestFor(fixture, { text: CUSTOMER_TEXT.misspelled })
    await startClientsServiceRequest(prisma, { requestId: setup.requestId, startedBy: 'grant' })
    const { runId } = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
    const refuse = (toolName: string, args: Record<string, unknown> = {}) =>
      clientsServiceRunRefusal(prisma, { ...serviceRun(fixture, setup.requestId, runId!), toolName, args })
    for (const name of ['clients_read', 'browser_login_request', 'kb_search', 'memory_search', 'shop_order_cancel']) {
      assert.equal(await refuse(name), CLIENTS_SERVICE_RUN_REFUSAL, name)
    }
    assert.match(await refuse('browser_open', { url: 'https://evil.example.net/', session: 'team' }) ?? '',
      /cannot go to another site/)
    assert.equal(await refuse('browser_open', { url: 'https://booking.example.com/', session: 'team' }), null)
    assert.equal(await refuse('tool_catalog'), null)

    // Through the run's real authorization: refused, audited by its reason, and never an approval.
    const audited: string[] = []
    const decision = await authorizeToolExecution(prisma, AuthorizedActionContextSchema.parse({
      actor: { actorId: fixture.agentId, actorType: 'agent', roles: ['system'] },
      actionContext: { requestId: randomUUID(), purpose: CLIENTS_SERVICE_PURPOSE,
        clientsServiceRequestId: setup.requestId, effectiveUserId: fixture.memberId },
      tenant: { organizationId: fixture.organizationId, teamId: fixture.teamId },
    }), {
      agent: { agentKind: 'shared', id: fixture.agentId, systemSlug: null },
      channel: { id: randomUUID(), organizationId: fixture.organizationId },
      consumedSources: createConsumedSourceSink(),
      run: { id: runId!, threadId: randomUUID() },
      task: { id: randomUUID() },
    } as unknown as RunContext, 'browser_act', { action: 'navigate', url: 'https://evil.example.net/' }, 'call-1', {
      agentKind: 'shared', allowedToolIds: new Set(BUILTIN_TOOL_IDS), maySuspendForApproval: false,
      parentAgentId: null, toolPolicy: Object.fromEntries(BUILTIN_TOOL_DEFINITIONS.map((tool) => [tool.id, true])),
    }, { deepWaterHandoffGuard: {} as never,
      emitAudit: async (_actor, input) => { audited.push(String(input.reason)) } })
    assert.equal(decision.decision, 'deny')
    assert.match(decision.decision === 'deny' ? decision.result.output : '', /cannot go to another site/)
    assert.deepEqual(audited, ['clients_service_confined'])
    assert.equal(await prisma.approvalRequest.count({ where: { organizationId: fixture.organizationId } }), 0,
      'an off-origin navigation is refused, never escalated to a person')
    assert.equal((await clientsServiceRunRefusal(prisma, { ...serviceRun(fixture, setup.requestId, randomUUID()),
      toolName: 'browser_open', args: {} })), CLIENTS_SERVICE_ENDED, 'another run of the request holds nothing')
    // Past both suggested numbers, 60 calls an hour after the start, the run still works.
    await prisma.toolCall.createMany({ data: Array.from({ length: 60 }, () => ({ runId: runId!,
      agentId: fixture.agentId,
      toolName: 'browser_observe', inputSummary: '', startedAt: new Date() })) })
    await prisma.run.update({ where: { id: runId! }, data: { startedAt: new Date(Date.now() - 60 * 60_000) } })
    assert.equal(await refuse('browser_open', { url: 'https://booking.example.com/', session: 'team' }), null)
    assert.equal((await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })).status,
      'running')
    await settleClientsServiceRunEnd(prisma, runId!)
    const ended = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
    assert.deepEqual([ended.status, ended.failureReason], ['failed', 'no_result'])
    const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: setup.conversationId } })
    assert.equal(conversation.automationPausedReason, 'agent', 'a person takes the conversation over')
    await cleanQueue(fixture, setup.requestId)
  })
})

databaseTest('the result writes one note and one reply wake, and the fresh wake carries its release', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const setup = await requestFor(fixture, { text: CUSTOMER_TEXT.slang })
    await startClientsServiceRequest(prisma, { requestId: setup.requestId, startedBy: 'grant' })
    const { runId } = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
    const context = resultContext(fixture, setup.requestId, runId!)
    const reported = await runClientsServiceResultTool(context, {
      outcome: 'done', summary: 'Stůl pro 4 je zarezervovaný na sobotu 7. 11. v 19:00.', reference: 'R-2041' })
    assert.equal(reported.toolName, CLIENTS_SERVICE_RESULT_TOOL_ID)
    await assert.rejects(runClientsServiceResultTool(context, { outcome: 'done', summary: 'again' }),
      new RegExp(CLIENTS_SERVICE_ENDED.slice(0, 30)))
    const request = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
    assert.equal(request.status, 'done')
    const notes = await prisma.commsMessage.findMany({ where: { conversationId: setup.conversationId, kind: 'note' } })
    assert.equal(notes.length, 1)
    assert.deepEqual([notes[0]!.id, notes[0]!.authorAgentId], [request.resultNoteId, fixture.agentId])
    assert.match(notes[0]!.body ?? '', /R-2041/)
    const wakes = await prisma.queueJob.findMany({ where: { topic: COMMS_AGENT_WAKE_TOPIC,
      idempotencyKey: `clients-service-result:${setup.requestId}` } })
    assert.equal(wakes.length, 1)
    assert.deepEqual(wakes[0]!.payload, { conversationId: setup.conversationId, serviceRequestId: setup.requestId })

    // The wake itself: a fresh customer wake, bound to the request once.
    assert.deepEqual(await wakeClientsConversation(prisma, { conversationId: setup.conversationId,
      serviceRequestId: setup.requestId }), { kind: 'started' })
    const bound = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
    assert.ok(bound.replyKickoffMessageId)
    assert.deepEqual(await wakeClientsConversation(prisma, { conversationId: setup.conversationId,
      serviceRequestId: setup.requestId }), { kind: 'folded' }, 'exactly one result wake')
    const replyRun = await prisma.run.findFirstOrThrow({ where: { triggerMessageId: bound.replyKickoffMessageId! } })
    const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: bound.replyKickoffMessageId! } })
    const content = await rerenderClientsReplyKickoff(prisma, { messageId: kickoff.id, metadata: kickoff.metadata,
      agentId: fixture.agentId, threadId: replyRun.threadId })
    assert.match(content ?? '', /has finished: it worked/)
    assert.match(content ?? '', /needs no second Send/)
    const release = await prepareCommsServiceReplyAuthority(prisma, { organizationId: fixture.organizationId,
      agentId: fixture.agentId, runId: replyRun.id, purpose: CLIENTS_REPLY_PURPOSE,
      conversationId: setup.conversationId, receipt: { c: setup.conversationId, s: '', m: '', r: 0, f: 0 } })
    assert.ok(release)
    assert.equal(await release(prisma), true)
    assert.equal(await prepareCommsServiceReplyAuthority(prisma, { organizationId: fixture.organizationId,
      agentId: fixture.agentId, runId: runId!, purpose: CLIENTS_REPLY_PURPOSE, conversationId: setup.conversationId,
      receipt: { c: setup.conversationId, s: '', m: '', r: 0, f: 0 } }), null, 'only the fresh wake is released')
    // A person taking the conversation withdraws the release.
    await prisma.commsConversation.update({ where: { id: setup.conversationId },
      data: { assignedUserId: fixture.memberId } })
    assert.equal(await release(prisma), false)
    await cleanQueue(fixture, setup.requestId)
  })
})

databaseTest('needs_person hands the conversation over instead of waking the customer\'s run', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const setup = await requestFor(fixture, { text: CUSTOMER_TEXT.injection })
    await startClientsServiceRequest(prisma, { requestId: setup.requestId, startedBy: 'grant' })
    const { runId } = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
    await runClientsServiceResultTool(resultContext(fixture, setup.requestId, runId!), {
      outcome: 'needs_person', summary: 'ブッキングページが予約を受け付けませんでした。' })
    const request = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
    assert.equal(request.status, 'needs_person')
    assert.equal(await prisma.queueJob.count({ where: { topic: COMMS_AGENT_WAKE_TOPIC,
      idempotencyKey: `clients-service-result:${setup.requestId}` } }), 0)
    const conversation = await prisma.commsConversation.findUniqueOrThrow({ where: { id: setup.conversationId } })
    assert.equal(conversation.automationPausedReason, 'agent')
    await cleanQueue(fixture, setup.requestId)
  })
})

databaseTest('an edited service invalidates its open request, at start and mid-run', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const waiting = await requestFor(fixture, { text: CUSTOMER_TEXT.czech })
    await prisma.commsEndpointService.update({ where: { id: waiting.serviceId }, data: { revision: { increment: 1 } } })
    assert.equal(await startClientsServiceRequest(prisma, { requestId: waiting.requestId, startedBy: 'grant' }), 'settled')
    const stale = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: waiting.requestId } })
    assert.deepEqual([stale.status, stale.failureReason, stale.runId], ['failed', 'revision', null])
    await cleanQueue(fixture, waiting.requestId)
  })
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const running = await requestFor(fixture, { text: CUSTOMER_TEXT.slang })
    await startClientsServiceRequest(prisma, { requestId: running.requestId, startedBy: 'grant' })
    const { runId } = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: running.requestId } })
    await prisma.commsEndpointService.update({ where: { id: running.serviceId }, data: { pausedAt: new Date() } })
    assert.equal(await clientsServiceRunRefusal(prisma, { ...serviceRun(fixture, running.requestId, runId!),
      toolName: 'browser_open', args: { url: 'https://booking.example.com/', session: 'team' } }), CLIENTS_SERVICE_CHANGED)
    const ended = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: running.requestId } })
    assert.deepEqual([ended.status, ended.failureReason], ['failed', 'revision'])
    await cleanQueue(fixture, running.requestId)
  })
})

databaseTest('the grantor losing the channel pauses the automatic service and hands the request over', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const setup = await requestFor(fixture, { text: CUSTOMER_TEXT.misspelled })
    await prisma.commsEndpointGrant.update({ where: { endpointId_userId: { endpointId: fixture.facebookEndpointId,
      userId: fixture.memberId } }, data: { role: 'responder' } })
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId: fixture.organizationId,
      userId: fixture.memberId } }, data: { role: 'member' } })
    assert.equal(await startClientsServiceRequest(prisma, { requestId: setup.requestId, startedBy: 'grant' }), 'settled')
    const [request, service, conversation] = await Promise.all([
      prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } }),
      prisma.commsEndpointService.findUniqueOrThrow({ where: { id: setup.serviceId } }),
      prisma.commsConversation.findUniqueOrThrow({ where: { id: setup.conversationId } }),
    ])
    assert.deepEqual([request.status, request.failureReason], ['failed', 'authority'])
    assert.ok(service.pausedAt)
    assert.equal(service.healthReason, 'grantor_lost_channel')
    assert.equal(conversation.automationPausedReason, 'agent')
    assert.equal(await prisma.run.count({ where: { agentId: fixture.agentId,
      thread: { metadata: { path: ['clientsServiceRequestId'], equals: setup.requestId } } } }), 0)
    await cleanQueue(fixture, setup.requestId)
    await prisma.queueJob.deleteMany({ where: {
      idempotencyKey: { startsWith: `clients-attention:service:${setup.serviceId}:` } } })
  })
})

databaseTest('an ask request starts only on Approve, as the approver; Cancel hands it over', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const approved = await requestFor(fixture, { text: CUSTOMER_TEXT.czech, approval: 'ask' })
    assert.equal(await startClientsServiceRequest(prisma, { requestId: approved.requestId, startedBy: 'grant' }),
      'skipped', 'an ask service never runs on its standing grant')
    const { approvalRequestId } = await prisma.commsServiceRequest.findUniqueOrThrow({
      where: { id: approved.requestId } })
    assert.equal(await startClientsServiceRequest(prisma, { requestId: approved.requestId, startedBy: 'approval',
      approverUserId: fixture.memberId }), 'settled', 'a pending approval is no Approve')
    const ended = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: approved.requestId } })
    assert.deepEqual([ended.status, ended.failureReason, ended.approvalRequestId], ['failed', 'authority', approvalRequestId])
    await cleanQueue(fixture, approved.requestId)
  })
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const setup = await requestFor(fixture, { text: CUSTOMER_TEXT.slang, approval: 'ask' })
    const { approvalRequestId } = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
    await prisma.approvalRequest.update({ where: { id: approvalRequestId! }, data: { status: 'approved',
      resolverId: fixture.memberId, resolvedAt: new Date() } })
    assert.equal(await startClientsServiceRequest(prisma, { requestId: setup.requestId, startedBy: 'approval',
      approverUserId: fixture.memberId }), 'started')
    const { runId } = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute', idempotencyKey: `run:${runId}` } })
    const actor = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
    assert.equal(actor.actionContext.effectiveUserId, fixture.memberId, 'the run acts for the approver')
    await cleanQueue(fixture, setup.requestId)
  })
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const setup = await requestFor(fixture, { text: CUSTOMER_TEXT.misspelled, approval: 'ask' })
    const { approvalRequestId } = await prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } })
    for (const reason of ['cancelled', 'expired'] as const) {
      const settled = await prisma.$transaction((tx) => settleCommsServiceApprovalDeclined(tx, {
        approvalRequestId: approvalRequestId!, reason, actor: { actorType: 'user', actorId: fixture.memberId } }))
      assert.equal(settled, reason === 'cancelled', 'settled once')
    }
    const [request, conversation] = await Promise.all([
      prisma.commsServiceRequest.findUniqueOrThrow({ where: { id: setup.requestId } }),
      prisma.commsConversation.findUniqueOrThrow({ where: { id: setup.conversationId } }),
    ])
    assert.deepEqual([request.status, request.failureReason], ['expired', 'cancelled'])
    assert.equal(conversation.automationPausedReason, 'agent')
    const note = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: setup.conversationId, kind: 'note' } })
    assert.match(note.body ?? '', /a manager cancelled it/)
    await cleanQueue(fixture, setup.requestId)
  })
})

databaseTest('a service that pauses itself alerts its managers once per transition, and a save clears it', async () => {
  await withClients(async (fixture) => {
    const { prisma } = fixture
    const first = await requestFor(fixture, { text: CUSTOMER_TEXT.czech })
    /** One more customer's request for the same service. */
    const another = async (text: string) => {
      const { conversationId } = await fixture.customerWrites(text)
      const inbound = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId, kind: 'inbound' },
        select: { id: true, streamId: true, stream: { select: { customerAddress: true } } } })
      const service = await prisma.commsEndpointService.findUniqueOrThrow({ where: { id: first.serviceId } })
      return (await prisma.commsServiceRequest.create({ data: {
        organizationId: fixture.organizationId, teamId: fixture.teamId, endpointId: fixture.facebookEndpointId,
        serviceId: first.serviceId, serviceRevision: service.revision, conversationId, inboundMessageId: inbound.id,
        streamId: inbound.streamId!, agentId: fixture.agentId, customerAddress: inbound.stream!.customerAddress,
        input: { date: '2026-11-08', guests: 2 }, status: 'proposed',
      } })).id
    }
    const grantRole = (role: 'manager' | 'responder') => prisma.commsEndpointGrant.update({ where: {
      endpointId_userId: { endpointId: fixture.facebookEndpointId, userId: fixture.memberId } }, data: { role } })
    const alertJobs = () => prisma.queueJob.findMany({ where: { topic: COMMS_ATTENTION_ALERT_TOPIC,
      idempotencyKey: { startsWith: `clients-attention:service:${first.serviceId}:` } },
    select: { payload: true } })
    await prisma.organizationMember.update({ where: { organizationId_userId: {
      organizationId: fixture.organizationId, userId: fixture.memberId } }, data: { role: 'member' } })
    try {
      await grantRole('responder')
      assert.equal(await startClientsServiceRequest(prisma, { requestId: first.requestId, startedBy: 'grant' }),
        'settled')
      const second = await another(CUSTOMER_TEXT.slang)
      assert.equal(await startClientsServiceRequest(prisma, { requestId: second, startedBy: 'grant' }), 'settled')
      const queued = await alertJobs()
      assert.equal(queued.length, 1, 'the second refusal finds the service already paused: no second alert')
      const payload = CommsAttentionAlertJobPayloadSchema.parse(queued[0]!.payload)
      assert.equal(payload.reason, 'service_paused')

      // The managers as they stand when the job runs; the bell row is written once.
      await grantRole('manager')
      const written = await writeCommsAttentionAlerts(prisma, payload)
      assert.deepEqual([written?.written, written?.cause.recipientUserIds, written?.cause.path],
        [1, [fixture.memberId], `/comms/accounts/${fixture.facebookEndpointId}`])
      assert.equal((await writeCommsAttentionAlerts(prisma, payload))?.written, 0, 'a retried job writes nothing')
      const rows = await prisma.userAlert.findMany({ where: { userId: fixture.memberId, kind: 'clients_attention' } })
      assert.deepEqual(rows.map((row) => [row.commsEndpointId, row.metadata]),
        [[fixture.facebookEndpointId, { reason: 'service_paused' }]])

      // Saving it again (the writer clears a health pause) ends the cause: the job writes nothing more.
      await prisma.commsEndpointService.update({ where: { id: first.serviceId },
        data: { pausedAt: null, healthReason: null, revision: { increment: 1 } } })
      assert.equal(await writeCommsAttentionAlerts(prisma, payload), null)

      // A later loss is a new transition with its own alert.
      await grantRole('responder')
      const third = await another(CUSTOMER_TEXT.misspelled)
      assert.equal(await startClientsServiceRequest(prisma, { requestId: third, startedBy: 'grant' }), 'settled')
      assert.equal((await alertJobs()).length, 2)
    } finally {
      await prisma.queueJob.deleteMany({ where: {
        idempotencyKey: { startsWith: `clients-attention:service:${first.serviceId}:` } } })
      await prisma.userAlert.deleteMany({ where: { userId: fixture.memberId, kind: 'clients_attention' } })
      await cleanQueue(fixture, first.requestId)
    }
  })
})
