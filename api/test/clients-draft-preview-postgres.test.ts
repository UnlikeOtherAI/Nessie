import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Readable } from 'node:stream'
import Fastify from 'fastify'
import { hashJsonValue, type FileService } from '@nessie/runtime'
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
    let bytesMissing = false
    let opened = 0
    const bytes = Buffer.from('Controlled approval attachment')
    const fileService = { openStream: async () => {
      opened += 1
      return bytesMissing ? null : { stream: Readable.from([bytes]) }
    } } as unknown as FileService
    registerCustomerCommsReplyRoutes(app, { ...commsRouteDeps(fixture, memberId), fileService,
      requireActorContext: () => viewer })
    const preview = async () => {
      const response = await app.inject({ method: 'GET', url: `/api/v1/comms/approvals/${approval.id}/draft` })
      const inbox = await app.inject({ method: 'GET', url: `/api/v1/comms/conversations/${conversationId}/draft-approval` })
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
      for (const mode of ['on_request', 'auto', 'draft'] as const) {
        await prisma.commsEndpointAgentAccess.update({ where: {
          endpointId_agentId: { endpointId, agentId: agent.id },
        }, data: { mode } })
        const reviewed = await preview()
        assert.equal(reviewed.statusCode, 200, `The pinned human can review a valid ${mode} proposal`)
        assert.deepEqual(reviewed.json(), response.json(), 'The access mode does not change the frozen email')
      }
      const file = await prisma.attachment.create({ data: { organizationId, commsMessageId: message.id,
        filename: 'support-note.txt', mime: 'text/plain', kind: 'file', sizeBytes: BigInt(bytes.length),
        storageKey: `clients-approval-${randomUUID()}` } })
      const withFile = { ...args, attachmentIds: [file.id] }
      await prisma.approvalRequest.update({ where: { id: approval.id }, data: { resumeState: { args: withFile } } })
      assert.equal((await preview()).statusCode, 404, 'frozen hash includes the entire attachment selection')
      await prisma.approvalRequest.update({ where: { id: approval.id }, data: { argsHash: hashJsonValue(withFile) } })
      const filePreview = await preview()
      assert.equal(filePreview.statusCode, 200, filePreview.body)
      assert.deepEqual(filePreview.json().data.attachments, [{ kind: 'file', id: file.id, name: file.filename,
        contentType: file.mime, sizeBytes: String(bytes.length), downloadUrl: `/api/attachments/${file.id}`,
        thumbnailUrl: null, width: null, height: null, fetch: null }])
      const beforeRemoved = opened
      await prisma.attachment.update({ where: { id: file.id }, data: { removedAt: new Date() } })
      assert.equal((await preview()).statusCode, 404, 'removed files fail the entire proposal closed')
      assert.equal(opened, beforeRemoved, 'removed file bytes are never opened')
      await prisma.attachment.update({ where: { id: file.id }, data: { removedAt: null } })
      bytesMissing = true
      assert.equal((await preview()).statusCode, 404, 'missing immutable bytes fail the proposal closed')
      bytesMissing = false
      const hiddenMessage = await prisma.message.create({ data: { threadId: thread.id,
        role: 'assistant', content: 'An inaccessible activity-room file' } })
      await prisma.attachment.update({ where: { id: file.id }, data: {
        commsMessageId: null, messageId: hiddenMessage.id } })
      const beforeUnreadable = opened
      assert.equal((await preview()).statusCode, 404, 'an unreadable private-channel file cannot be projected')
      assert.equal(opened, beforeUnreadable, 'access is checked before opening any file bytes')
      const foreignProject = await prisma.project.create({ data: { organizationId, name: 'Another team' } })
      const foreignTeam = await prisma.team.create({ data: { projectId: foreignProject.id, name: 'Another team' } })
      const foreignChannel = await prisma.channel.create({ data: { organizationId, projectId: foreignProject.id,
        teamId: foreignTeam.id, label: 'Public elsewhere', slug: `elsewhere-${randomUUID()}`,
        type: 'standard', visibility: 'public' } })
      const foreignThread = await prisma.thread.create({ data: { channelId: foreignChannel.id } })
      await prisma.message.update({ where: { id: hiddenMessage.id }, data: { threadId: foreignThread.id } })
      assert.equal((await preview()).statusCode, 404, 'public files in another team cannot be projected')
      await prisma.attachment.update({ where: { id: file.id }, data: { messageId: null, commsMessageId: message.id } })
      await prisma.approvalRequest.update({ where: { id: approval.id }, data: {
        resumeState: { args }, argsHash: hashJsonValue(args) } })
      await prisma.run.update({ where: { id: run.id }, data: { status: 'completed' } })
      assert.equal((await app.inject({ method: 'GET', url:
        `/api/v1/comms/conversations/${conversationId}/draft-approval` })).statusCode, 404,
      'a stale approval outside the waiting run is not projected')
      await prisma.run.update({ where: { id: run.id }, data: { status: 'waiting_approval' } })
      const otherThread = await prisma.thread.create({ data: { channelId: channel.id } })
      const other = await prisma.commsConversation.create({ data: { organizationId,
        topic: 'Another customer conversation', agentThreadId: otherThread.id,
        streams: { create: { streamId } } } })
      await prisma.run.update({ where: { id: run.id }, data: { threadId: otherThread.id } })
      assert.equal((await app.inject({ method: 'GET', url:
        `/api/v1/comms/conversations/${other.id}/draft-approval` })).statusCode, 404,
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
      await prisma.commsMessage.create({ data: { conversationId, streamId, kind: 'inbound',
        body: 'Another email', occurredAt: new Date(Date.now() + 1000), rfcMessageId: '<newer@example.test>' } })
      assert.equal((await preview()).statusCode, 409, 'unattended receipts still target the latest incoming message')
      const explicit = { ...args, replyToken: encodeClientsReplyToken({ c: conversationId, s: streamId,
        m: message.id, r: 1, f: 1, e: [message.id] }) }
      await prisma.approvalRequest.update({ where: { id: approval.id },
        data: { resumeState: { args: explicit }, argsHash: hashJsonValue(explicit) } })
      const oldPreview = await preview()
      assert.equal(oldPreview.statusCode, 200, oldPreview.body)
      assert.deepEqual(oldPreview.json().data.replyReference, {
        occurredAt: message.occurredAt.toISOString(), coveredCount: 1,
      })
      const contact = await prisma.commsContact.create({ data: { organizationId, teamId: fixture.teamId } })
      const identity = await prisma.commsContactIdentity.create({ data: { organizationId, teamId: fixture.teamId,
        contactId: contact.id, provider: 'email', senderKey: 'customer@example.test',
        firstSeenAt: new Date(), lastSeenAt: new Date() } })
      await prisma.commsStream.update({ where: { id: streamId }, data: { identityId: identity.id } })
      const second = await prisma.commsConversation.create({ data: { organizationId, topic: 'Follow-up question' } })
      const secondStream = await prisma.commsStream.create({ data: { endpointId, identityId: identity.id,
        customerAddress: identity.senderKey, externalStreamId: randomUUID(), subject: 'Follow-up subject',
        conversations: { create: { conversationId: second.id } } } })
      const secondEmail = await prisma.commsMessage.create({ data: { conversationId: second.id,
        streamId: secondStream.id, kind: 'inbound', body: 'A separate question', occurredAt: new Date() } })
      const combined = { ...args, attachmentIds: [file.id], replyToken: encodeClientsReplyToken({
        c: conversationId, s: streamId,
        m: message.id, r: 1, f: 1, e: [secondEmail.id, message.id], x: [
          { c: conversationId, s: streamId, r: 1, f: 1 }, { c: second.id, s: secondStream.id, r: 1, f: 1 },
        ] }) }
      await prisma.approvalRequest.update({ where: { id: approval.id },
        data: { resumeState: { args: combined }, argsHash: hashJsonValue(combined) } })
      const combinedPreview = await preview()
      assert.equal(combinedPreview.statusCode, 200, combinedPreview.body)
      assert.deepEqual(combinedPreview.json().data.replyReference, {
        occurredAt: message.occurredAt.toISOString(), coveredCount: 2,
      })
      assert.deepEqual(combinedPreview.json().data.attachments, filePreview.json().data.attachments,
        'Coverage and the exact authorized attachment selection share one complete preview')
      assert.deepEqual(combinedPreview.json().data.coveredEmails, [
        { id: secondEmail.id, conversationId: second.id, subject: secondStream.subject,
          occurredAt: secondEmail.occurredAt.toISOString(), replyTarget: false },
        { id: message.id, conversationId, subject: 'Printer support',
          occurredAt: message.occurredAt.toISOString(), replyTarget: true },
      ], 'review keeps selected order, source subjects and exactly one RFC target')
      await prisma.attachment.update({ where: { id: file.id }, data: { removedAt: new Date() } })
      assert.equal((await preview()).statusCode, 404,
        'A valid coverage receipt cannot bypass removed attachment access')
      await prisma.attachment.update({ where: { id: file.id }, data: { removedAt: null } })
      await prisma.commsConversation.update({ where: { id: second.id }, data: { revision: 2 } })
      assert.equal((await preview()).statusCode, 409, 'a changed secondary email thread refuses the whole preview')
      await prisma.commsConversation.update({ where: { id: second.id }, data: { revision: 1 } })
      await prisma.commsEndpointAgentAccess.delete({ where: { endpointId_agentId: { endpointId, agentId: agent.id } } })
      assert.equal((await preview()).statusCode, 404, 'revoking the agent grant removes the preview')
      assert.equal(await prisma.mailboxSendAction.count({ where: { connectionId: fixture.mailboxId } }), 0,
        'reading and refusing an approval never calls SMTP')
    } finally {
      await app.close()
    }
  })
})
