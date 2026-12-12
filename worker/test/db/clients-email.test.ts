import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { createUoaHumanAdmission, prepareActorHumanAuthority } from '@nessie/runtime'
import {
  parseInboundEmail, SmtpError,
} from '@nessie/agent-mail'
import {
  AuthorizedActionContextSchema, CLIENTS_REPLY_PURPOSE, RunExecuteJobPayloadSchema,
  TriggerEventDispatchJobPayloadSchema,
} from '@nessie/schemas'
import {
  authorizeCommsMailboxAgent, listCommsEndpointAgentCandidates, sendCommsMailboxReply, setCommsEndpointAgentAccess,
  mailAutomationSettings, findChannelResponder, claimCommsReply, lockClientsEmailTakeover,
} from '@nessie/team-admin'

import { claimInboundEmailTurns, watchMaySendInboundEmailTurn } from '../../../packages/team-admin/src/inbound-email-send-claim.js'
import { withSmtp } from './clients-email-smtp-fixture.js'
import { dispatchMailTool } from '../../src/run/mail-tool-dispatch.js'
import { dispatchMailboxArrival } from '../../src/control/mailbox-arrivals.js'
import { dispatchEventTriggers } from '../../src/control/trigger-events.js'
import { syncEnrolledCommsEndpoint } from '../../src/control/comms-endpoint-sync.js'
import { evaluateClientsSendGate } from '../../src/run/execute/clients-send-gate.js'
import { revalidateClientsReplyRunAdmission } from '../../src/run/execute/clients-reply-admission.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runClientsReplyTool } from '../../src/run/pa-tools/clients-tools.js'
import { dispatchClientsTool } from '../../src/run/clients-tool-dispatch.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { approveEmailReply, withEmail, message, conversationOf, replyToken } from './clients-email-fixture.js'
import { META_WORKER_ENCRYPTION } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('the same native email turn can be claimed once across a Clients copy and a saved watch', async () => {
  await withEmail(async fixture => {
    await fixture.activate()
    const copy = message()
    await fixture.sync([copy])
    const { prisma, organizationId, teamId, address } = fixture
    const conversation = await conversationOf(fixture)
    const incoming = await prisma.commsMessage.findFirstOrThrow({ where: {
      conversationId: conversation.id, kind: 'inbound',
    } })
    const turn = { organizationId, teamId, mailbox: address.toUpperCase(),
      sender: copy.from!, messageId: `<${copy.messageId!.toUpperCase()}>` }
    const [clients, watch] = await Promise.all([
      claimCommsReply(prisma, { organizationId, conversationId: conversation.id, streamId: incoming.streamId!,
        endpointId: fixture.endpointId, inReplyToMessageId: incoming.id, idempotencyKey: randomUUID(),
        body: 'Reviewed reply', expectedRevision: conversation.revision,
        expectedSendFenceRevision: conversation.sendFenceRevision, conversationWide: true,
        emailAccount: { teamId, address }, author: { kind: 'person', userId: fixture.memberId } }),
      prisma.$transaction(async tx => await watchMaySendInboundEmailTurn(tx, turn, turn.messageId, fixture.agentId)
        && await claimInboundEmailTurns(tx, [turn], { source: 'mailbox', requestId: randomUUID(),
          connectionId: fixture.mailboxId })),
    ])
    assert.equal(Number(clients === 'claimed') + Number(watch), 1)
    assert.equal(await prisma.operationReceipt.count({ where: { scopeKind: 'inbound_email_send', organizationId } }), 1)
  })
})

databaseTest('Clients takeover fences a reserved watch and keeps an uncertain send until its receipt settles', async () => {
  await withEmail(async fixture => {
    await fixture.activate()
    const copy = message()
    await fixture.sync([copy])
    const { prisma, organizationId, teamId, address } = fixture
    const conversation = await conversationOf(fixture)
    const incoming = await prisma.commsMessage.findFirstOrThrow({ where: {
      conversationId: conversation.id, kind: 'inbound',
    } })
    const turn = { organizationId, teamId, mailbox: address, sender: copy.from!, messageId: copy.messageId! }
    const watch = { source: 'mailbox' as const, requestId: randomUUID(), connectionId: fixture.mailboxId }
    await prisma.$transaction(async tx => {
      assert.equal(await claimInboundEmailTurns(tx, [turn], watch), true)
      assert.equal(await watchMaySendInboundEmailTurn(tx, turn, turn.messageId, fixture.agentId, watch), true)
    })
    await prisma.mailboxSendAction.create({ data: { id: randomUUID(), connectionId: fixture.mailboxId,
      ownerUserId: fixture.memberId, organizationId, clientRequestId: watch.requestId,
      contentFingerprint: 'fixture', messageId: `${randomUUID()}@example.test`, state: 'delivery_unknown' } })
    const taken = await prisma.$transaction(async tx => {
      await lockClientsEmailTakeover(tx, conversation.id)
      return tx.commsConversation.update({ where: { id: conversation.id }, data: { assignedUserId: fixture.memberId,
        revision: { increment: 1 }, sendFenceRevision: { increment: 1 } } })
    })
    await prisma.$transaction(async tx => {
      assert.equal(await watchMaySendInboundEmailTurn(tx, turn, turn.messageId, fixture.agentId, watch), false)
    })
    assert.equal(await claimCommsReply(prisma, { organizationId, conversationId: taken.id, streamId: incoming.streamId!,
      endpointId: fixture.endpointId, inReplyToMessageId: incoming.id, idempotencyKey: randomUUID(),
      body: 'Operator reply', expectedRevision: taken.revision, expectedSendFenceRevision: taken.sendFenceRevision,
      conversationWide: true, emailAccount: { teamId, address }, author: { kind: 'person', userId: fixture.memberId } }),
    'changed')
    await prisma.mailboxSendAction.updateMany({ where: { connectionId: fixture.mailboxId,
      clientRequestId: watch.requestId }, data: { state: 'sent', sentAt: new Date() } })
    await fixture.sync([copy])
    assert.ok((await prisma.commsMessage.findUniqueOrThrow({ where: { id: incoming.id } })).repliedAt)
  })
})

databaseTest('shared folder arrivals reuse the granted responder and current folder policy gates body reads and queued work',
  async () => {
    await withEmail(async (fixture) => {
      await fixture.grant('draft', fixture.endpointId)
      await fixture.activate()
      const folder = 'Projects/Podpora'
      const scope = { folder, uidFrom: 210, uidUntil: 211, uidValidity: 7, automationExcluded: true }
      let providerCalls = 0
      await syncEnrolledCommsEndpoint({ prisma: fixture.prisma, encryptionSecret: META_WORKER_ENCRYPTION,
        realtimeTransport: { publishWs: async () => undefined },
        syncMailbox: async () => { providerCalls += 1; throw new Error('Excluded folders must stop before body reads') },
      }, { endpointId: fixture.endpointId, ...scope })
      assert.equal(providerCalls, 0, 'provider structural Spam/Junk placement defaults to no action')
      const settings = (action: string) => ({ version: 1, teams: { [fixture.teamId]: {
        defaultAction: 'inherit', folderActions: { [folder]: action }, routingTriggerIds: {},
      } } })
      await fixture.prisma.mailboxConnection.update({ where: { id: fixture.mailboxId },
        data: { mailAutomationSettings: settings(fixture.agentId) } })
      await fixture.prisma.commsEndpoint.update({ where: { id: fixture.endpointId },
        data: { liveCursor: 'inbox-cursor', historyCursor: 'manual-inbox-history' } })
      await fixture.sync([message({ id: '210' })], false, fixture.endpointId, scope)
      assert.equal(fixture.providerCalls.body, 1)
      const endpoint = await fixture.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: fixture.endpointId } })
      assert.equal(endpoint.liveCursor, 'inbox-cursor')
      assert.equal(endpoint.historyCursor, 'manual-inbox-history')
      const conversation = await conversationOf(fixture)
      const stream = await fixture.prisma.commsStream.findFirstOrThrow({ where: { endpointId: fixture.endpointId } })
      assert.equal(stream.providerFolderId, folder)
      assert.equal(stream.mailAutomationExcluded, true)
      assert.equal(await fixture.prisma.run.count({ where: { agentId: fixture.agentId } }), 1)
      const job = await fixture.prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
        payload: { path: ['agentId'], equals: fixture.agentId } } })
      const payload = RunExecuteJobPayloadSchema.parse(job.payload)
      const actualRun = await fixture.prisma.run.findFirstOrThrow({ where: { agentId: fixture.agentId } })
      const context = { agent: { id: fixture.agentId }, run: actualRun,
        channel: { organizationId: fixture.organizationId }, commsConversationId: conversation.id } as RunContext
      assert.equal(await revalidateClientsReplyRunAdmission(fixture.prisma, context, payload), 'admitted')
      for (const changed of ['none', randomUUID()]) {
        await fixture.prisma.mailboxConnection.update({ where: { id: fixture.mailboxId },
          data: { mailAutomationSettings: settings(changed) } })
        assert.equal(await revalidateClientsReplyRunAdmission(fixture.prisma, context, payload), 'cancelled')
      }
    })
  })

databaseTest('draft arrivals wake the agent but an unapproved direct reply never reaches SMTP', async () => {
  await withEmail(async (fixture) => {
    await fixture.grant('draft', fixture.endpointId)
    await fixture.activate()
    await fixture.sync([message()])
    const conversation = await conversationOf(fixture)
    const run = await fixture.prisma.run.findFirstOrThrow({ where: { agentId: fixture.agentId } })
    const job = await fixture.prisma.queueJob.findFirstOrThrow({ where: { idempotencyKey: `run:${run.id}` } })
    const actor = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
    assert.deepEqual(actor.actionContext.billingOrigin, { userId: fixture.memberId })
    assert.equal(actor.actionContext.effectiveUserId, undefined)
    const context = fixture.toolContext({ conversationId: conversation.id, runId: run.id })
    let smtp = 0
    context.commsMailboxSend = async () => { smtp += 1 }
    await assert.rejects(runClientsReplyTool(context, { replyToken: await replyToken(context), text: 'Navrhuji odpověď.' }),
      /could not be sent/)
    assert.equal(smtp, 0)
    assert.equal(await fixture.prisma.commsMessage.count({ where: { conversationId: conversation.id, kind: 'outbound' } }), 0)
  })
})

databaseTest('a selected generic mailbox agent replies through Clients helper authority and exact human approval', async () => {
  await withEmail(async (fixture) => {
    const { prisma, agentId, organizationId } = fixture
    const responder = await prisma.agent.create({ data: { name: 'Existing responder', organizationId,
      teamId: fixture.teamId, ownerUserId: fixture.memberId, visibility: 'team' } })
    await setCommsEndpointAgentAccess(prisma, { organizationId, endpointId: fixture.endpointId,
      agentId: responder.id, actorUserId: fixture.memberId, mode: 'auto' })
    await prisma.agent.update({ where: { id: agentId }, data: { toolPolicy: {
      mailbox_read: true, mailbox_send: true, clients_list: true, clients_read: true, clients_reply: true } } })
    await prisma.mailboxConnection.update({ where: { id: fixture.mailboxId },
      data: { createdByUserId: fixture.memberId } })
    await prisma.mailboxConnectionAgentAccess.create({ data: { connectionId: fixture.mailboxId, agentId,
      organizationId, grantedByUserId: fixture.memberId } })
    const actor = AuthorizedActionContextSchema.parse({ actor: { actorId: fixture.memberId,
      actorType: 'user', roles: ['admin'] }, tenant: { organizationId, teamId: fixture.teamId },
      actionContext: { requestId: randomUUID() } })
    const humanAuthorityAdmission = createUoaHumanAdmission(prisma)
    const admitted = await prepareActorHumanAuthority(humanAuthorityAdmission, actor)
    assert.equal(admitted.decision.status, 'allowed')
    assert.ok(admitted.actorContext)
    const adminContext = { prisma, actorContext: admitted.actorContext, humanAuthorityAdmission,
      channel: { organizationId, teamId: fixture.teamId } } as BuiltinToolRuntimeContext
    const helperRef = { accountId: fixture.mailboxId, agentId }
    const inspected = await dispatchMailTool('email_account_clients_access', helperRef, adminContext, '{}')
    assert.equal(inspected?.success, true, inspected?.output)
    assert.ok(JSON.parse(inspected!.output).candidates.some((agent: { agentId: string }) => agent.agentId === agentId))
    const granted = await dispatchMailTool('email_account_clients_access', { ...helperRef, allowed: true }, adminContext, '{}')
    assert.equal(granted?.success, true, granted?.output)
    const denied = await dispatchMailTool('email_account_clients_access', { ...helperRef,
      agentId: responder.id, allowed: false }, adminContext, '{}')
    assert.equal(denied?.success, false, 'helper tool cannot remove the existing responder')
    const saved = await mailAutomationSettings({ prisma, encryptionKeyRing: META_WORKER_ENCRYPTION },
      { organizationId, teamId: fixture.teamId, userId: fixture.memberId, isManager: true }, actor,
      { id: fixture.mailboxId, kind: 'mailbox' }, { defaultAction: 'none', folderActions: { INBOX: agentId } },
      async () => [{ id: 'INBOX', name: 'Inbox', excluded: false }], async () => ({}))
    assert.ok(saved && typeof saved === 'object')
    await fixture.activate()
    await fixture.sync([message()])
    assert.equal(await prisma.run.count({ where: { agentId: { in: [agentId, responder.id] } } }), 0)
    await prisma.$transaction((tx) => dispatchMailboxArrival(tx, { organizationId, accountId: fixture.mailboxId,
      source: 'mailbox', userId: fixture.memberId, teamId: fixture.teamId, receiptId: randomUUID(),
      uidFrom: 1, uidUntil: 2, uidValidity: 1 }))
    const arrival = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'trigger.event.dispatch',
      payload: { path: ['payload', 'connectionId'], equals: fixture.mailboxId } } })
    await dispatchEventTriggers(prisma, TriggerEventDispatchJobPayloadSchema.parse(arrival.payload))
    const conversation = await conversationOf(fixture)
    const parked = await prisma.run.findFirstOrThrow({ where: { agentId } })
    const continued = await prisma.run.create({ data: { agentId, threadId: parked.threadId,
      continuationOfRunId: parked.id, status: 'running' } })
    const context = fixture.toolContext({ conversationId: conversation.id, runId: continued.id, wake: false })
    context.channel.teamId = fixture.teamId
    const bypass = await dispatchMailTool('mailbox_send', { connectionId: fixture.mailboxId,
      to: ['customer@example.test'], subject: 'Support request', text: 'Bypass' }, context, '{}')
    assert.equal(bypass?.success, false, 'mailbox permission cannot bypass the enrolled sender fence')
    const receipt = await replyToken(context)
    const readCall = await prisma.toolCall.create({ data: { runId: parked.id, agentId,
      toolName: 'clients_read', inputSummary: '{}', outputPreview: `replyToken: ${receipt}`,
      success: true, startedAt: new Date(), endedAt: new Date() } })
    const durableRead = await prisma.toolCall.findUniqueOrThrow({ where: { id: readCall.id } })
    const args = { replyToken: /replyToken: (\S+)/.exec(durableRead.outputPreview!)![1]!,
      text: 'Here is the reviewed answer.' }
    assert.equal(conversation.agentThreadId, null, 'the generic reader did not also create a Clients customer wake')
    const approval = await approveEmailReply(fixture, context, args, parked.id)
    await withSmtp(async (send, received) => {
      context.commsMailboxSend = send
      await prisma.approvalRequest.update({ where: { id: approval.id }, data: { proofConsumedAt: null } })
      await assert.rejects(runClientsReplyTool(context, args), /could not be sent/)
      assert.equal(received.length, 0, 'an approved row without the consumed human receipt cannot send')
      await prisma.approvalRequest.update({ where: { id: approval.id }, data: { proofConsumedAt: new Date() } })
      await assert.rejects(runClientsReplyTool(context, { ...args, text: 'Changed unreviewed words.' }), /could not be sent/)
      assert.equal(received.length, 0)
      const sent = await dispatchClientsTool('clients_reply', args, context, '{}')
      assert.equal(sent?.success, true, sent?.output)
      const replayed = await dispatchClientsTool('clients_reply', args, context, '{}')
      assert.equal(replayed?.success, true, replayed?.output)
      assert.equal(received.length, 1, 'the exact approved helper reply and replay dispatch SMTP once')
      assert.ok(received[0]!.includes(`From: ${fixture.address}`))
      delete context.actorContext.approval
      await assert.rejects(runClientsReplyTool(context, args), /could not be sent/)
      assert.equal(received.length, 1, 'a same-key replay cannot bypass the consumed human decision')
    })
    assert.equal((await findChannelResponder(prisma, fixture.endpointId))?.agentId, responder.id)
    assert.equal((await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id,
      kind: 'outbound' } })).authorAgentId, agentId)
    await prisma.queueJob.deleteMany({ where: { payload: { path: ['actorContext', 'tenant', 'organizationId'],
      equals: organizationId } } })
    const removed = await dispatchMailTool('email_account_clients_access', { ...helperRef, allowed: false }, adminContext, '{}')
    assert.equal(removed?.success, true, removed?.output)
    assert.equal((await findChannelResponder(prisma, fixture.endpointId))?.agentId, responder.id)
  })
})

databaseTest('revoking human approval after the claim prevents SMTP even in legacy auto mode', async () => {
  await withEmail(async (fixture) => {
    await fixture.grant('auto', fixture.endpointId)
    await fixture.activate()
    await fixture.sync([message()])
    const conversation = await conversationOf(fixture)
    const inbound = await fixture.prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id,
      kind: 'inbound' } })
    let checks = 0
    let smtp = 0
    await assert.rejects(sendCommsMailboxReply(fixture.prisma, {
      organizationId: fixture.organizationId, conversationId: conversation.id, streamId: inbound.streamId!,
      inReplyToMessageId: inbound.id, idempotencyKey: randomUUID(), body: 'This was automatic.',
      expectedRevision: conversation.revision, expectedSendFenceRevision: conversation.sendFenceRevision,
      author: { kind: 'agent', agentId: fixture.agentId }, authorize: async () => true,
      authorizeDraftSend: async () => {
        checks += 1
        return checks === 1
      },
    }, { encryptionSecret: META_WORKER_ENCRYPTION, sendMailbox: async () => { smtp += 1 } }))
    assert.equal(smtp, 0)
    assert.equal(checks, 2, 'the final transport boundary independently rereads the human decision')
    assert.equal((await fixture.prisma.commsMessage.findFirstOrThrow({ where: {
      conversationId: conversation.id, kind: 'outbound' } })).deliveryState, 'failed')
  })
})

databaseTest('on-request agents send manually proposed email only through reviewed continuations', async () => {
  await withEmail(async (fixture) => {
    await fixture.grant('draft', fixture.endpointId)
    await fixture.activate()
    await fixture.sync([message()])
    await fixture.grant('on_request', fixture.endpointId)
    const conversation = await conversationOf(fixture)
    const context = fixture.toolContext({ conversationId: conversation.id, wake: false })
    const args = { replyToken: await replyToken(context), text: 'The answer you asked me to prepare.' }
    await withSmtp(async (send, received) => {
      context.commsMailboxSend = send
      await assert.rejects(runClientsReplyTool(context, args), /could not be sent/)
      assert.equal(received.length, 0)
      await approveEmailReply(fixture, context, args)
      await runClientsReplyTool(context, args)
      await runClientsReplyTool(context, args)
      assert.equal(received.length, 1, 'manual mode retains a reachable, exact human Send with same-key recovery')
    })
  })
})

for (const root of [null, 'inherit', 'none']) databaseTest(
  `legacy Clients Inbox responder drafts with root ${root} and only a human Send settles once`, async () => {
  await withEmail(async (fixture) => {
    const { prisma, organizationId, endpointId, agentId } = fixture
    await fixture.grant('auto', endpointId)
    await fixture.activate()
    await prisma.mailboxConnection.update({ where: { id: fixture.mailboxId }, data: {
      mailAutomationSettings: root === null ? {} : { version: 1, teams: { [fixture.teamId]: {
        defaultAction: root, folderActions: {}, routingTriggerIds: {},
      } } },
    } })
    const inbound = message()
    const synced = await fixture.sync([inbound])
    assert.equal(synced.historyComplete, true)
    const conversation = await conversationOf(fixture)
    const run = await prisma.run.findFirstOrThrow({ where: { agentId, threadId: conversation.agentThreadId! } })
    const job = await prisma.queueJob.findFirstOrThrow({ where: { topic: 'run.execute',
      idempotencyKey: `run:${run.id}` } })
    const actor = AuthorizedActionContextSchema.parse((job.payload as { actorContext: unknown }).actorContext)
    assert.equal(actor.actor.actorType, 'agent')
    assert.equal(actor.actionContext.purpose, CLIENTS_REPLY_PURPOSE)
    assert.equal(actor.actionContext.effectiveUserId, undefined)
    assert.equal(await revalidateClientsReplyRunAdmission(prisma, { agent: { id: agentId }, run,
      channel: { organizationId },
      commsConversationId: conversation.id } as RunContext, { actorContext: actor }), 'admitted')
    const context = fixture.toolContext({ conversationId: conversation.id, runId: run.id })
    const token = await replyToken(context)
    const room = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: endpointId } })
    const gateContext = { agent: { id: agentId }, channel: { organizationId },
      commsConversationId: conversation.id, consumedSources: context.consumedSources } as unknown as RunContext
    const gate = await evaluateClientsSendGate(prisma, gateContext, {
      args: { replyToken: token }, purpose: CLIENTS_REPLY_PURPOSE,
    })
    assert.equal(gate.required, true)
    assert.ok(room.roomChannelId)
    await withSmtp(async (send, received) => {
      context.commsMailboxSend = send
      const args = { replyToken: token, text: "Hello, I'm a good helper." }
      await assert.rejects(runClientsReplyTool(context, args), /could not be sent/)
      assert.equal(received.length, 0, 'an automatic customer wake cannot send even under a legacy auto grant')
      context.actorContext.approval = { approvalId: randomUUID(), approvalProof: 'not-a-consumed-human-receipt' }
      await assert.rejects(runClientsReplyTool(context, args), /could not be sent/)
      assert.equal(received.length, 0, 'an actor-supplied approval claim is not human authority')
      await approveEmailReply(fixture, context, args)
      const result = await runClientsReplyTool(context, args)
      assert.equal(result.outputPreview, 'Sent to the customer.')
      const replay = await runClientsReplyTool(context, args)
      assert.equal(replay.outputPreview, 'Sent to the customer.')
      assert.equal(received.length, 1)
      assert.match(received[0]!, /^Auto-Submitted: auto-replied$/m)
      assert.ok(received[0]!.includes(`In-Reply-To: <${inbound.messageId}>`))
      assert.equal((await parseInboundEmail(received[0]!)).textBody, "Hello, I'm a good helper.")
    })
    const outbound = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id, kind: 'outbound' } })
    assert.equal(outbound.authorAgentId, agentId)
    assert.equal(outbound.authorUserId, null)
    assert.equal(outbound.deliveryState, 'sent')
    const answered = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id, kind: 'inbound' } })
    assert.ok(answered.repliedAt)
    await fixture.sync([inbound])
    assert.equal(await prisma.run.count({ where: { agentId, continuationOfRunId: null } }), 1,
      'duplicate intake does not create another customer wake')
  })
})

databaseTest('empty and short baselines complete; activation does not replay history, own sends or RFC automatic mail', async () => {
  await withEmail(async (fixture) => {
    assert.equal((await fixture.sync([])).historyComplete, true)
    const old = message({ arrivedAt: new Date(Date.now() - 3_600_000).toISOString(),
      receivedAt: '2099-01-01T00:00:00.000Z' })
    await fixture.sync([old])
    await fixture.grant('auto', fixture.endpointId)
    await fixture.activate()
    const suppressed = [old, message({ from: fixture.address }), message({ automated: true }),
      message({ arrivedAt: null }), message({ messageId: null })]
    await fixture.sync(suppressed)
    assert.equal(await fixture.prisma.run.count({ where: { agentId: fixture.agentId } }), 0)
    await fixture.sync([message()], true)
    assert.equal(await fixture.prisma.run.count({ where: { agentId: fixture.agentId } }), 0, 'history flag cannot wake')
    await fixture.sync([...suppressed, message({ receivedAt: '1999-01-01T00:00:00.000Z' })])
    assert.equal(await fixture.prisma.run.count({ where: { agentId: fixture.agentId } }), 1,
      'first fresh trusted arrival wakes despite old RFC Date')
  })
})

databaseTest('a person uses the shared email reply claim without an agent role or automatic-response header', async () => {
  await withEmail(async (fixture) => {
    await fixture.activate()
    await fixture.sync([message()])
    let conversation = await conversationOf(fixture)
    await fixture.prisma.commsConversation.update({ where: { id: conversation.id },
      data: { assignedUserId: fixture.memberId } })
    conversation = await conversationOf(fixture)
    const inbound = await fixture.prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id,
      kind: 'inbound' } })
    const input = { organizationId: fixture.organizationId, conversationId: conversation.id,
      streamId: inbound.streamId!, inReplyToMessageId: inbound.id, idempotencyKey: randomUUID(),
      body: 'Here is the answer.', expectedRevision: conversation.revision,
      expectedSendFenceRevision: conversation.sendFenceRevision,
      author: { kind: 'person' as const, userId: fixture.memberId }, authorize: async () => true }
    await withSmtp(async (sendMailbox, received) => {
      const deps = { encryptionSecret: META_WORKER_ENCRYPTION, sendMailbox }
      const sent = await sendCommsMailboxReply(fixture.prisma, input, deps)
      assert.equal(sent.deliveryState, 'sent')
      assert.equal((await sendCommsMailboxReply(fixture.prisma, input, deps)).messageId, sent.messageId)
      assert.equal(received.length, 1)
      assert.ok(!received[0]!.includes('Auto-Submitted:'))
      const row = await fixture.prisma.commsMessage.findUniqueOrThrow({ where: { id: sent.messageId } })
      assert.equal(row.authorUserId, fixture.memberId)
      assert.equal(row.authorAgentId, null)
    })
  })
})

databaseTest('email delegation refuses foreign/private agents and revocation, read-only and person takeover prevent SMTP', async () => {
  await withEmail(async (fixture) => {
    const { prisma, endpointId, agentId, organizationId, memberId } = fixture
    const otherTeam = await prisma.team.create({ data: { projectId: (await prisma.team.findUniqueOrThrow({
      where: { id: fixture.teamId } })).projectId, name: 'Other team' } })
    await prisma.agent.update({ where: { id: agentId }, data: { teamId: otherTeam.id } })
    const candidates = await listCommsEndpointAgentCandidates(prisma, { organizationId, endpointId,
      teamId: fixture.teamId, viewerUserId: memberId, uoaMembershipVerified: false })
    assert.equal(candidates.agents.some((agent) => agent.agentId === agentId), false)
    await assert.rejects(fixture.grant('auto', endpointId), /cannot answer/)
    await prisma.agent.update({ where: { id: agentId }, data: { teamId: fixture.teamId, visibility: 'private' } })
    await assert.rejects(fixture.grant('auto', endpointId), /cannot answer/)
    await prisma.agent.update({ where: { id: agentId }, data: { visibility: 'team' } })
    await fixture.grant('auto', endpointId)
    await fixture.sync([message()])
    assert.equal(await prisma.run.count({ where: { agentId } }), 0, 'read-only cannot wake a sending agent')
    await fixture.activate()
    await fixture.sync([message()])
    const conversation = await conversationOf(fixture)
    const context = fixture.toolContext({ conversationId: conversation.id })
    let smtp = 0
    context.commsMailboxSend = async () => { smtp += 1 }
    let token = await replyToken(context)
    await prisma.commsConversation.update({ where: { id: conversation.id }, data: { assignedUserId: memberId } })
    await assert.rejects(runClientsReplyTool(context, { replyToken: token, text: 'Hello' }), /could not be sent|handling/)
    assert.equal(smtp, 0)
    await prisma.commsConversation.update({ where: { id: conversation.id }, data: { assignedUserId: null } })
    token = await replyToken(context)
    await prisma.commsEndpointGrant.delete({ where: { endpointId_userId: { endpointId, userId: memberId } } })
    assert.equal(await authorizeCommsMailboxAgent(prisma, { endpointId, agentId }), false)
    await assert.rejects(runClientsReplyTool(context, { replyToken: token, text: 'Hello' }), /not been added|could not be sent/)
    assert.equal(smtp, 0)
    await assert.rejects(setCommsEndpointAgentAccess(prisma, { organizationId, endpointId, agentId,
      actorUserId: memberId, mode: 'auto' }), /Endpoint not found/)
  })
})

databaseTest('ambiguous SMTP delivery keeps the claim and a replay never dispatches it twice', async () => {
  await withEmail(async (fixture) => {
    await fixture.grant('auto', fixture.endpointId)
    await fixture.activate()
    await fixture.sync([message()])
    const conversation = await conversationOf(fixture)
    const context = fixture.toolContext({ conversationId: conversation.id })
    let calls = 0
    context.commsMailboxSend = async () => { calls += 1; throw new SmtpError('lost after DATA', null, 'transient', true) }
    const token = await replyToken(context)
    const args = { replyToken: token, text: 'Hello' }
    await approveEmailReply(fixture, context, args)
    await assert.rejects(runClientsReplyTool(context, args), /may or may not|Do not send/)
    const replay = await runClientsReplyTool(context, args)
    assert.match(replay.outputPreview, /may or may not/)
    assert.equal(calls, 1)
    const stream = await fixture.prisma.commsStream.findFirstOrThrow({ where: { endpointId: fixture.endpointId } })
    assert.ok(stream.sendClaimId)
    const outbound = await fixture.prisma.commsMessage.findFirstOrThrow({ where: { conversationId: conversation.id,
      kind: 'outbound' } })
    assert.equal(outbound.deliveryState, 'delivery_unknown')
  })
})

databaseTest('forwarded copy imported first does not wake; explicitly addressed channel sends the only correct From', async () => {
  await withEmail(async (fixture) => {
    const { prisma, organizationId, teamId, memberId, agentId } = fixture
    const copy = await prisma.mailboxConnection.create({ data: { organizationId, teamId, label: 'Forwarded support',
      address: `forwarded-${randomUUID()}@example.test`, username: 'copy@example.test',
      imapHost: 'mail.example.test', imapPort: 993, smtpHost: 'mail.example.test', smtpPort: 465, status: 'active' } })
    const copiedEndpoint = await prisma.commsEndpoint.create({ data: { organizationId, teamId,
      provider: 'email', mailboxConnectionId: copy.id, externalAccountId: copy.id, address: copy.address,
      label: 'Forwarded support', status: 'active', senderActivatedAt: new Date(), monitorUserId: memberId,
      grants: { create: { userId: memberId, role: 'manager', grantedByUserId: memberId } } } })
    await fixture.grant('auto', fixture.endpointId)
    await fixture.grant('auto', copiedEndpoint.id)
    await fixture.activate()
    const incoming = message({ to: [fixture.address] })
    await fixture.sync([incoming], false, copiedEndpoint.id)
    assert.equal(await prisma.run.count({ where: { agentId } }), 0, 'forwarded copy does not choose the sender')
    const copied = await prisma.commsMessage.findFirstOrThrow({ where: { stream: { endpointId: copiedEndpoint.id } } })
    assert.ok(copied.noReplyNeededAt)
    await fixture.sync([incoming])
    assert.equal(await prisma.run.count({ where: { agentId } }), 1)
    const original = await conversationOf(fixture)
    const context = fixture.toolContext({ conversationId: original.id })
    await withSmtp(async (send, received) => {
      context.commsMailboxSend = send
      const args = { replyToken: await replyToken(context), text: "Hello, I'm a good helper." }
      await approveEmailReply(fixture, context, args)
      await runClientsReplyTool(context, args)
      assert.equal(received.length, 1)
      assert.ok(received[0]!.includes(`From: ${fixture.address}`))
    })
  })
})
