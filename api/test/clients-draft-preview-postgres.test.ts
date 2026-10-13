import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { hashJsonValue } from '@nessie/runtime'
import { encodeClientsReplyToken } from '@nessie/team-admin'
import { registerCustomerCommsReplyRoutes } from '../src/routes/customer-comms-replies.js'
import { createActorContextFromClaims } from '../src/services/auth.js'
import { resolveApprovalRequest } from '../src/services/approvals.js'
import { actor, commsRouteDeps, enableCommsMonitor, withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

test('HTTP identity admission never inherits caller-supplied independent billing origin', () => {
  const claims = { sub: randomUUID(), org: randomUUID(), proj: randomUUID(), team: randomUUID(),
    sid: 'session', exp: 2_000_000_000, iat: 1_000_000_000, providerId: 'uoa', providerType: 'uoa' as const,
    roles: ['admin'], actionContext: { billingOrigin: { userId: randomUUID() } } }
  const admitted = createActorContextFromClaims(claims)
  assert.equal(admitted.actor.actorType, 'user')
  assert.equal(admitted.actionContext.billingOrigin, undefined)
  assert.equal(admitted.actor.actorId, claims.sub)
})

databaseTest('Clients preview pins the human, selected team, exact frozen call and current mail authority', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, memberId, endpointId, conversationId, streamId } = fixture
    await enableCommsMonitor(fixture)
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    await prisma.commsStream.update({ where: { id: streamId }, data: { subject: 'Printer support' } })
    const agent = await prisma.agent.create({ data: { organizationId, teamId: fixture.teamId,
      visibility: 'team', name: 'Support', agentKind: 'shared' } })
    await prisma.commsEndpointAgentAccess.create({ data: { endpointId, agentId: agent.id,
      organizationId, mode: 'draft', grantedByUserId: memberId } })
    const channel = await prisma.channel.create({ data: { organizationId, teamId: fixture.teamId,
      projectId: (await prisma.team.findUniqueOrThrow({ where: { id: fixture.teamId } })).projectId,
      label: 'Review', slug: `clients-draft-review-${randomUUID()}`, type: 'standard', visibility: 'private' } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    await prisma.commsConversation.update({ where: { id: conversationId }, data: { agentThreadId: thread.id } })
    assert.equal(await prisma.channelMember.count({ where: { channelId: channel.id } }), 0)
    const approvalId = randomUUID()
    const expiresAt = new Date(Date.now() + 60_000)
    const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'waiting_approval',
      waitKind: null, waitRef: null, waitExpiresAt: null } })
    const message = await prisma.commsMessage.create({ data: { conversationId, streamId, kind: 'inbound',
      body: 'potřebuju pomoct s tiskárnou pls', occurredAt: new Date(), rfcMessageId: '<controlled@example.test>' } })
    const args = { replyToken: encodeClientsReplyToken({ c: conversationId, s: streamId, m: message.id, r: 1, f: 1 }),
      text: '  The complete reviewed answer.  ' }
    const approval = await prisma.approvalRequest.create({ data: { id: approvalId, organizationId,
      teamId: fixture.teamId, projectId: channel.projectId, agentId: agent.id,
      channelId: channel.id, runId: run.id, requesterId: agent.id, requiredApproverUserId: memberId,
      action: 'tool.invoke', reason: 'Review the reply', toolName: 'clients_reply', toolCallId: randomUUID(),
      argsHash: hashJsonValue(args), resumeState: { args }, context: { externalDisclosureSources: ['Support note'] },
      continuationToken: randomUUID(), expiresAt } })
    let viewer = actor(organizationId, memberId)
    const app = Fastify()
    registerCustomerCommsReplyRoutes(app, { ...commsRouteDeps(fixture, memberId), requireActorContext: () => viewer })
    const preview = async () => {
      const response = await app.inject({ method: 'GET', url: `/api/comms/approvals/${approval.id}/draft` })
      const inbox = await app.inject({ method: 'GET', url: `/api/comms/conversations/${conversationId}/draft-approval` })
      assert.equal(inbox.statusCode, response.statusCode, inbox.body)
      if (response.statusCode === 200) assert.deepEqual(inbox.json(), response.json())
      return response
    }
    try {
      const response = await preview()
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.headers['cache-control'], 'private, no-store')
      const mailbox = await prisma.mailboxConnection.findUniqueOrThrow({ where: { id: fixture.mailboxId } })
      assert.deepEqual(response.json().data, { approvalId: approval.id, mailboxAddress: mailbox.address,
        to: ['customer@example.test'], cc: [], bcc: [], subject: 'Printer support',
        text: 'The complete reviewed answer.', externalDisclosureSources: ['Support note'], status: 'pending',
        expiresAt: approval.expiresAt.toISOString() })
      await prisma.run.update({ where: { id: run.id }, data: { status: 'completed' } })
      assert.equal((await app.inject({ method: 'GET', url:
        `/api/comms/conversations/${conversationId}/draft-approval` })).statusCode, 404,
      'a stale approval outside the waiting run is not projected')
      await prisma.run.update({ where: { id: run.id }, data: { status: 'waiting_approval' } })
      const otherThread = await prisma.thread.create({ data: { channelId: channel.id } })
      const other = await prisma.commsConversation.create({ data: { organizationId,
        topic: 'Another customer conversation', agentThreadId: otherThread.id,
        streams: { create: { streamId } } } })
      await prisma.run.update({ where: { id: run.id }, data: { threadId: otherThread.id } })
      assert.equal((await app.inject({ method: 'GET', url:
        `/api/comms/conversations/${other.id}/draft-approval` })).statusCode, 404,
      'a valid pinned draft cannot be projected into another conversation')
      await prisma.run.update({ where: { id: run.id }, data: { threadId: thread.id } })
      await prisma.commsConversation.delete({ where: { id: other.id } })
      assert.equal(await prisma.channelMember.count({ where: { channelId: channel.id } }), 0,
        'Inbox review never grants activity-room membership')
      viewer = actor(organizationId, fixture.outsiderId)
      assert.equal((await preview()).statusCode, 404, 'another org admin cannot disclose the pinned draft')
      viewer = { ...actor(organizationId, memberId), tenant: { organizationId, teamId: randomUUID() as never } }
      assert.equal((await preview()).statusCode, 404, 'a selected team cannot read another team draft')
      viewer = actor(organizationId, memberId)
      await prisma.approvalRequest.update({ where: { id: approval.id }, data: { resumeState: {
        args: { ...args, text: 'Unreviewed alteration' },
      } } })
      assert.equal((await preview()).statusCode, 404, 'frozen argument hash covers every body byte')
      await prisma.approvalRequest.update({ where: { id: approval.id }, data: { resumeState: { args } } })
      await prisma.commsConversation.update({ where: { id: conversationId }, data: { revision: 2 } })
      assert.equal((await preview()).statusCode, 409, 'changed source requires a new proposal')
      await prisma.commsConversation.update({ where: { id: conversationId }, data: { revision: 1 } })
      for (const spoofed of [{ ...viewer, actor: { ...viewer.actor, actorType: 'agent' as const } },
        { ...viewer, actionContext: { ...viewer.actionContext, agentCredentialId: 'paired-agent' } }]) {
        const result = await resolveApprovalRequest(prisma, approval.id, spoofed, 'approved')
        assert(result && 'error' in result && result.error === 'APPROVER_REQUIRED')
        assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status, 'pending')
      }
      await prisma.commsEndpointAgentAccess.delete({ where: { endpointId_agentId: { endpointId, agentId: agent.id } } })
      assert.equal((await preview()).statusCode, 404, 'revoking the agent grant removes the preview')
      assert.equal(await prisma.mailboxSendAction.count({ where: { connectionId: fixture.mailboxId } }), 0,
        'reading and refusing an approval never calls SMTP')
    } finally {
      await app.close()
    }
  })
})
