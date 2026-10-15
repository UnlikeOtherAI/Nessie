import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { parseInboundEmail } from '@nessie/agent-mail'
import { CLIENTS_REPLY_PURPOSE } from '@nessie/schemas'
import { decodeClientsReplyToken, settleCommsReply } from '@nessie/team-admin'
import { dispatchClientsTool } from '../../src/run/clients-tool-dispatch.js'
import { runClientsReplyTool } from '../../src/run/pa-tools/clients-tools.js'
import { hashJsonValue } from '../../src/run/tool-util.js'
import { evaluateClientsSendGate } from '../../src/run/execute/clients-send-gate.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { withEmail, withSmtp, message, conversationOf } from './clients-email-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('reviewed older email replies keep exact RFC threading and settle only their three selected messages', async () => {
  await withEmail(async (fixture) => {
    await fixture.grant('auto', fixture.endpointId)
    await fixture.activate()
    const emails = Array.from({ length: 4 }, (_, index) => message({
      receivedAt: new Date(Date.UTC(2026, 0, 1, 10, index)).toISOString(),
      arrivedAt: new Date(Date.now() + 1000 + index * 1000).toISOString(),
      body: `Incoming question ${index + 1}: Dobrý den, helo wher is my ordr??`,
    }))
    await fixture.sync(emails)
    const { prisma, agentId, organizationId } = fixture
    const conversation = await conversationOf(fixture)
    const inbound = await prisma.commsMessage.findMany({ where: { conversationId: conversation.id, kind: 'inbound' },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] })
    assert.equal(inbound.length, 4)
    const parked = await prisma.run.findFirstOrThrow({ where: { agentId } })
    const continued = await prisma.run.create({ data: { agentId, threadId: parked.threadId,
      continuationOfRunId: parked.id, status: 'running' } })
    const context = fixture.toolContext({ conversationId: conversation.id, runId: continued.id, wake: false })
    const read = await dispatchClientsTool('clients_read', { messageId: inbound[0]!.id,
      coveredMessageIds: inbound.slice(0, 3).map((row) => row.id), limit: 1 }, context, '{}')
    assert(read?.success)
    const replyToken = /replyToken: (\S+)/.exec(read.output)![1]!
    assert.equal(decodeClientsReplyToken(replyToken)?.m, inbound[0]!.id)
    assert(read.output.includes(inbound[0]!.body), 'the selected older email is outside the latest-one window but is read')
    const args = { replyToken, text: 'Here is the combined answer to your three emails.' }
    const gate = await evaluateClientsSendGate(prisma, { agent: { id: agentId }, channel: { organizationId },
      commsConversationId: conversation.id, consumedSources: context.consumedSources } as unknown as RunContext,
    { args, purpose: CLIENTS_REPLY_PURPOSE })
    assert.equal(gate.required, true, 'explicit coverage always needs review even on automatic channels')
    const approval = await prisma.approvalRequest.create({ data: { organizationId, agentId, runId: parked.id,
      requesterId: agentId, action: 'tool.invoke', reason: 'Review these emails', status: 'approved',
      requiredApproverUserId: fixture.memberId, resolverId: fixture.memberId, resolvedAt: new Date(),
      continuationToken: randomUUID(), expiresAt: new Date(Date.now() + 60_000), toolName: 'clients_reply',
      toolCallId: context.toolCallId, argsHash: hashJsonValue(args), proofConsumedAt: new Date() } })
    context.actorContext.approval = { approvalId: approval.id, approvalProof: approval.continuationToken }
    await withSmtp(async (send, received) => {
      context.commsMailboxSend = send
      await runClientsReplyTool(context, args)
      await runClientsReplyTool(context, args)
      assert.equal(received.length, 1)
      assert(received[0]!.includes(`In-Reply-To: <${inbound[0]!.rfcMessageId}>`))
      assert.equal((await parseInboundEmail(received[0]!)).textBody, args.text)
      await assert.rejects(runClientsReplyTool(context, { ...args, replyToken: replyToken + ':' + inbound[3]!.id }))
      assert.equal(received.length, 1, 'a replay cannot change reviewed coverage')
    })
    const answered = await prisma.commsMessage.findMany({ where: { id: { in: inbound.map((row) => row.id) } },
      orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }] })
    const byId = new Map(answered.map((row) => [row.id, row]))
    assert(inbound.slice(0, 3).every((row) => byId.get(row.id)?.repliedAt), 'only the exact selected IDs are settled')
    assert.equal(byId.get(inbound[3]!.id)?.repliedAt, null)
  })
})

databaseTest('one reviewed reply covers three separate threads and late failure restores all three obligations', async () => {
  await withEmail(async (fixture) => {
    await fixture.grant('auto', fixture.endpointId)
    await fixture.activate()
    await fixture.sync([message()])
    const { prisma, organizationId, agentId } = fixture
    const anchor = await conversationOf(fixture)
    const first = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: anchor.id, kind: 'inbound' } })
    const origin = await prisma.commsStream.findUniqueOrThrow({ where: { id: first.streamId! } })
    const emails = [first]
    for (let index = 1; index < 3; index++) {
      const conversation = await prisma.commsConversation.create({ data: { organizationId, topic: `Question ${index}`,
        state: 'needs_reply', oldestNeedsReplyAt: new Date() } })
      const stream = await prisma.commsStream.create({ data: { endpointId: fixture.endpointId,
        identityId: origin.identityId, customerAddress: origin.customerAddress, externalStreamId: randomUUID(),
        conversations: { create: { conversationId: conversation.id } } } })
      emails.push(await prisma.commsMessage.create({ data: { conversationId: conversation.id, streamId: stream.id,
        kind: 'inbound', body: `Separate email ${index}`, occurredAt: new Date(), rfcMessageId: `${randomUUID()}@example.test` } }))
    }
    const fourth = await prisma.commsMessage.create({ data: { conversationId: emails[2]!.conversationId,
      streamId: emails[2]!.streamId, kind: 'inbound', body: 'A fourth unselected email', occurredAt: new Date() } })
    const parked = await prisma.run.findFirstOrThrow({ where: { agentId } })
    const continued = await prisma.run.create({ data: { agentId, threadId: parked.threadId,
      continuationOfRunId: parked.id, status: 'running' } })
    const context = fixture.toolContext({ conversationId: anchor.id, runId: continued.id, wake: false })
    const read = await dispatchClientsTool('clients_read', { messageId: first.id,
      coveredMessageIds: emails.map((row) => row.id), limit: 1 }, context, '{}')
    assert(read?.success)
    assert(read.output.includes('Separate email 2'))
    const replyToken = /replyToken: (\S+)/.exec(read.output)![1]!
    assert.equal(decodeClientsReplyToken(replyToken)?.x?.length, 3)
    const args = { replyToken, text: 'The combined answer to all three questions.' }
    const approval = await prisma.approvalRequest.create({ data: { organizationId, agentId, runId: parked.id,
      requesterId: agentId, action: 'tool.invoke', reason: 'Review combined reply', status: 'approved',
      requiredApproverUserId: fixture.memberId, resolverId: fixture.memberId, resolvedAt: new Date(),
      continuationToken: randomUUID(), expiresAt: new Date(Date.now() + 60_000), toolName: 'clients_reply',
      toolCallId: context.toolCallId, argsHash: hashJsonValue(args), proofConsumedAt: new Date() } })
    context.actorContext.approval = { approvalId: approval.id, approvalProof: approval.continuationToken }
    await withSmtp(async (send, received) => {
      context.commsMailboxSend = send
      await runClientsReplyTool(context, args)
      await runClientsReplyTool(context, args)
      assert.equal(received.length, 1)
      assert(received[0]!.includes(`In-Reply-To: <${first.rfcMessageId}>`))
    })
    const rows = await prisma.commsMessage.findMany({ where: { id: { in: emails.map((row) => row.id) } } })
    assert(rows.every((row) => row.repliedAt))
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({ where: { id: fourth.id } })).repliedAt, null)
    const outbound = await prisma.commsMessage.findFirstOrThrow({ where: { conversationId: anchor.id, kind: 'outbound' } })
    await prisma.$transaction((tx) => settleCommsReply(tx, { clientRequestId: outbound.clientRequestId!,
      deliveryState: 'failed', confirmedDeliveryFailure: true }))
    const restored = await prisma.commsMessage.findMany({ where: { id: { in: emails.map((row) => row.id) } } })
    assert(restored.every((row) => row.repliedAt === null))
    const conversations = await prisma.commsConversation.findMany({
      where: { id: { in: emails.map((row) => row.conversationId) } },
    })
    assert(conversations.every((row) => row.state === 'needs_reply'))
  })
})
