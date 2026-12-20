import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { hashJsonValue, type FileService } from '@nessie/runtime'
import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { projectTaskVisibilityFor, createAgentTrigger, createLivePersonDisplayResolver, encodeClientsReplyToken } from '@nessie/team-admin'
import type { AgentAccessScope } from '@prisma/client'
import Fastify from 'fastify'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { createMcpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { commsStagesReaderFor } from '../src/routes/comms/overview.js'
import { registerCommsConversationRecordRoutes } from '../src/routes/comms/conversation-records.js'
import { registerCommsConversationTicketRoutes } from '../src/routes/comms/conversation-tickets.js'
import { registerCustomerCommsConversationRoutes } from '../src/routes/customer-comms-conversations.js'
import { registerCustomerCommsReplyRoutes } from '../src/routes/customer-comms-replies.js'
import { registerCustomerCommsSenderRoutes } from '../src/routes/customer-comms-senders.js'
import { registerTaskRoutes } from '../src/routes/tasks.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import type { RouteDeps } from '../src/routes/types.js'
import { mintAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { createConversationTicketActions } from '../src/services/comms/conversation-ticket-actions.js'
import { addCommsConversationNote } from '../src/services/comms/conversation-changes.js'
import { loadCommsConversationAccess } from '../src/services/comms/access.js'
import { actor, commsRouteDeps, enableCommsMonitor, withFixture } from './comms-fixture.js'
import { PNG } from './newsletter-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('paired Clients conversation tools use the Inbox authority and fences over HTTP', async () => {
  await withFixture(async fixture => {
    const { prisma, organizationId, teamId, memberId, endpointId, conversationId, streamId } = fixture
    await enableCommsMonitor(fixture)
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    const { projectId } = await prisma.team.findUniqueOrThrow({ where: { id: teamId } })
    await prisma.projectMember.create({ data: { projectId, userId: memberId } })
    await prisma.user.update({ where: { id: memberId }, data: { preferences: { clientsSpokenLanguages: ['en'] } } })
    const message = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'Please check the printer.',
      occurredAt: new Date(), rfcMessageId: '<printer@example.test>',
    } })
    const reply = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', body: 'Máme návod.',
      occurredAt: new Date(message.occurredAt.getTime() + 1), deliveryState: 'failed',
      deliveryErrorCode: 'PROVIDER_REJECTED', translationSourceBody: 'We have a guide.',
      translationSourceLanguage: 'en', translationTargetLanguage: 'cs',
    } })
    const contact = await prisma.commsContact.create({ data: { organizationId, teamId } })
    const ticket = await prisma.task.create({ data: { organizationId, projectId, title: 'Check the printer' } })
    await prisma.commsConversationTicket.create({ data: { organizationId, conversationId, taskId: ticket.id } })
    const identity = await prisma.commsContactIdentity.create({ data: {
      organizationId, teamId, contactId: contact.id, provider: 'email', senderKey: 'customer@example.test',
      firstSeenAt: message.occurredAt, lastSeenAt: message.occurredAt,
    } })
    await prisma.commsStream.update({ where: { id: streamId }, data: { identityId: identity.id, subject: 'Printer' } })
    await prisma.commsContactLanguagePolicy.create({ data: {
      contactId: contact.id, languages: ['en'], preferredLanguage: 'en',
    } })
    const bytes = Buffer.from('Printer report')
    const attachment = await prisma.attachment.create({ data: {
      organizationId, commsMessageId: message.id, kind: 'file', filename: 'report.txt',
      mime: 'text/plain', sizeBytes: BigInt(bytes.length), storageKey: randomUUID(),
    } })
    const image = await prisma.attachment.create({ data: {
      organizationId, commsMessageId: message.id, kind: 'image', filename: 'printer.png',
      mime: 'image/png', sizeBytes: BigInt(PNG.length), storageKey: randomUUID(),
    } })
    await prisma.commsMessage.update({ where: { id: message.id }, data: {
      attachmentSummary: [{ kind: 'file', attachmentId: attachment.id },
        { kind: 'image', attachmentId: image.id }, { kind: 'file', fetch: 'failed' }],
    } })
    const agent = await prisma.agent.create({ data: { organizationId, teamId, name: 'Support',
      visibility: 'team', agentKind: 'shared' } })
    await prisma.commsEndpointAgentAccess.create({ data: { organizationId, endpointId,
      agentId: agent.id, mode: 'draft', grantedByUserId: memberId } })
    const base = commsRouteDeps(fixture, memberId)
    const deps = {
      ...base,
      authSecret: 'clients-conversation-parity-test-only',
      config: { ...base.config, mode: 'local',
        api: { rateLimit: { publicRouteIp: { max: 20, windowMs: 60_000 } } }, storage: {}, features: {} },
      rateLimiter: { guard: async () => ({ allowed: true, retryAfterSeconds: 0 }) },
      taskVisibilityFor: async (context: ReturnType<typeof actor>) => projectTaskVisibilityFor(prisma, {
        organizationId, teamId, userId: context.actor.actorId, isOrganizationAdmin: context.actor.roles?.includes('admin'),
      }),
      personDisplays: createLivePersonDisplayResolver(),
      fileService: { openStream: async (id: string) => id === attachment.id
        ? { attachment, stream: Readable.from([bytes]) }
        : id === image.id ? { attachment: image, stream: Readable.from([PNG]) } : null } as unknown as FileService,
      buildChannelRealtimeScopes: () => [],
      realtimeHub: { publishWs: async () => {} },
    } as unknown as RouteDeps
    const app = Fastify()
    registerGlobalAuthHook(app, {
      prisma, config: deps.config, rateLimiter: deps.rateLimiter,
      // Readback routes use a fixture session. /mcp verifies a real stored bearer.
      authenticateRequest: async () => true,
    })
    app.get('/health', { config: { public: true } }, async () => ({ ok: true }))
    registerMcpEndpointRoutes(app, deps, undefined, createMcpClientsRuntime(deps, {
      meta: null, sms: null, stages: commsStagesReaderFor(deps),
    }))
    registerTaskRoutes(app, deps)
    registerCustomerCommsConversationRoutes(app, deps)
    registerCustomerCommsReplyRoutes(app, deps)
    registerCustomerCommsSenderRoutes(app, deps)
    registerCommsConversationRecordRoutes(app, deps)
    registerCommsConversationTicketRoutes(app, deps)
    const origin = await app.listen({ host: '127.0.0.1', port: 0 })
    const clients: Client[] = []
    let preparedMessageId: string | undefined
    const connect = async (scopes: AgentAccessScope[], userId = memberId) => {
      const { token } = await mintAgentAccessCredential(prisma, {
        label: 'Clients conversation parity', organizationId, projectId, teamId, userId, scopes,
      })
      const client = new Client({ name: 'clients-parity', version: '1' })
      clients.push(client)
      await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin),
        { requestInit: { headers: { Authorization: 'Bearer ' + token } } }))
      return async (tool: string, args: Record<string, unknown>, expectedImage?: Buffer) => {
        const name = tool === 'task_get' ? 'nessie_task_get' : 'nessie_clients_' + tool
        const result = await client.callTool({ name, arguments: args })
        const blocks = result.content as Array<{ text?: string }>
        const content = blocks[0]?.text
        assert.ok(content?.startsWith('{'), `${tool}: ${content}`)
        if (expectedImage) assert.deepEqual(blocks[1], {
          type: 'image', data: expectedImage.toString('base64'), mimeType: 'image/png',
        })
        return JSON.parse(content)
      }
    }
    const get = async (suffix = '') => {
      const response = await fetch(origin + '/api/v1/comms/conversations/' + conversationId + suffix)
      assert.equal(response.status, 200, suffix + ' ' + await response.clone().text())
      return (await response.json()).data
    }

    try {
      const health = await fetch(origin + '/health')
      assert.equal(health.status, 200, await health.text())
      const call = await connect(['clients_read', 'clients_write', 'clients_send'])
      const ro = await connect(['clients_read'])
      const noClients = await connect(['documents_read'])
      // A first send from the Outbox waits under Outbox › Sent: out of the list, found by search.
      const firstSend = await prisma.commsConversation.create({ data: { organizationId, topic: 'Introduction',
        state: 'waiting_on_customer', awaitingFirstReply: true } })
      await prisma.commsStream.create({ data: { endpointId, externalStreamId: 'outbound:' + randomUUID(),
        customerAddress: 'first-send@example.test', conversations: { create: { conversationId: firstSend.id } } } })
      const listed = await call('conversation_list', { endpointId, teamId })
      assert.ok(Array.isArray(listed.conversations), JSON.stringify(listed))
      assert.deepEqual(listed.conversations.map((row: { id: string }) => row.id), [conversationId])
      assert.deepEqual((await call('conversation_list', { endpointId, search: 'first-send' })).conversations
        .map((row: { id: string }) => row.id), [firstSend.id])
      assert.ok(listed.conversations[0].automation)
      assert.equal(listed.conversations[0].lifecycle.key, 'uncontacted')
      assert.equal(listed.conversations[0].latestDelivery.deliveryState, 'failed')
      assert.deepEqual((await call('conversation_list', { endpointId: randomUUID() })).conversations, [])
      assert.deepEqual((await call('conversation_list', { assignee: fixture.outsiderId })).conversations, [])
      assert.deepEqual((await call('conversation_list', { stage: 'qualified' })).conversations, [])
      assert.equal((await call('conversation_list', { teamId: randomUUID() })).code, 'TEAM_NOT_CONNECTED')

      const detail = await call('conversation_get', { conversationId })
      assert.equal((await noClients('conversation_get', { conversationId })).scope, 'clients_read')
      assert.equal(detail.conversation.contact.id, contact.id)
      assert.equal(detail.clientLanguagePolicy.preferredLanguage, 'en')
      assert.deepEqual(detail.messages[0].attachmentIds, [attachment.id, image.id])
      assert.equal(detail.messages[0].replyDisposition, 'needs_reply')
      const failed = detail.messages.find((row: { id: string }) => row.id === reply.id)
      assert.equal(failed.deliveryErrorCode, 'PROVIDER_REJECTED')
      assert.equal(failed.translationSource.body, 'We have a guide.')
      const older = await prisma.commsConversation.create({ data: {
        organizationId, state: 'resolved', topic: 'Earlier printer support',
      } })
      const olderStream = await prisma.commsStream.create({ data: {
        endpointId, identityId: identity.id, externalStreamId: 'older-email-thread',
        customerAddress: identity.senderKey,
        conversations: { create: { conversationId: older.id } },
      } })
      const olderMessage = await prisma.commsMessage.create({ data: {
        conversationId: older.id, streamId: olderStream.id, kind: 'inbound', body: 'An earlier printer question.',
        occurredAt: new Date(message.occurredAt.getTime() - 60_000),
      } })
      const sender = { conversationId, identityId: identity.id, endpointId }
      assert.equal((await noClients('sender_get', sender)).scope, 'clients_read')
      const history = await call('sender_get', sender)
      assert.ok(history.messages.some((row: { id: string }) => row.id === message.id), JSON.stringify(history))
      assert.ok(history.messages.some((row: { id: string }) => row.id === olderMessage.id), JSON.stringify(history))
      assert.equal((await call('sender_get', { ...sender, before: 'invalid' })).code, 'VALIDATION_ERROR')
      const readCount = await prisma.commsConversationRead.count({
        where: { conversationId: { in: [conversationId, older.id] } },
      })
      assert.equal(readCount, 0)
      assert.deepEqual(history, await get(`/sender?identityId=${identity.id}&endpointId=${endpointId}`))
      assert.equal((await noClients('conversation_tickets_list', { conversationId })).scope, 'clients_read')
      const intake = { conversationId, messageId: message.id, action: 'compare' }
      assert.equal((await call('support_report', intake)).scope, 'boards_read')
      const support = await connect(['clients_read', 'clients_write', 'boards_read', 'boards_write'])
      assert.equal((await support('support_report', intake)).code, 'NOT_FOUND')
      const linked = await call('conversation_tickets_list', { conversationId })
      assert.deepEqual(linked, await get('/tickets'))
      assert.equal(linked.tickets[0]?.taskId, ticket.id, JSON.stringify(linked))
      assert.equal((await call('conversation_tickets_list', { conversationId: randomUUID() })).code, 'NOT_FOUND')
      assert.equal((await call('conversation_get', { conversationId: randomUUID() })).code, 'NOT_FOUND')
      const triage = await prisma.project.create({ data: { organizationId, teamId, name: 'Triage' } })
      const board = await prisma.board.create({ data: { organizationId, projectId: triage.id, name: 'Triage', position: 1 } })
      const target = await prisma.channel.create({ data: { organizationId, projectId: triage.id, teamId,
        slug: randomUUID(), label: 'Engineering', visibility: 'public' } })
      const cto = await prisma.agent.create({ data: { organizationId, teamId, projectId: triage.id, agentKind: 'shared',
        visibility: 'team', name: 'CTO', toolPolicy: { ticket_read: true } } })
      await prisma.agentBinding.create({ data: { agentId: cto.id, channelId: target.id } })
      await createAgentTrigger(prisma, cto.id, { type: 'event', name: 'Support', targetChannelId: target.id,
        config: { event: 'clients.support_triage', projectId: triage.id, boardId: board.id, endpointId } },
      { authorUserId: memberId })
      const responderId = fixture.outsiderId
      await prisma.organizationMember.updateMany({ where: { organizationId, userId: responderId }, data: { role: 'member' } })
      await prisma.teamMember.createMany({ data: [{ teamId, userId: responderId }], skipDuplicates: true })
      await prisma.commsEndpointGrant.create({ data: {
        endpointId, userId: responderId, role: 'responder', grantedByUserId: memberId } })
      await prisma.projectMember.create({ data: { projectId, userId: responderId } })
      const person = actor(organizationId, responderId, teamId)
      person.actor.roles = ['member']
      assert.ok((await loadCommsConversationAccess(prisma, person, conversationId))?.permissions.canNote)
      const actions = createConversationTicketActions(deps, app.log)
      await assert.rejects(actions.support(person, { ...intake, action: 'compare' }, { kind: 'token', keyId: 'api' }),
        { code: 'NOT_FOUND' })
      const responder = await connect(['clients_read', 'clients_write', 'boards_read', 'boards_write'], responderId)
      assert.equal((await responder('support_report', intake)).code, 'NOT_FOUND')
      const { comparisonRevision } = await support('support_report', intake)
      const handoff = { ...intake, comparisonRevision, action: 'create', title: 'Printer offline', reason: 'Cannot print invoices [source-only marker]' }
      const created = await support('support_report', handoff)
      assert.equal(created.triage, 'pending', JSON.stringify(created))
      assert.deepEqual(await support('support_report', handoff), created)
      assert.equal((await get('/tickets')).tickets.find((row: { taskId: string }) => row.taskId === created.taskId)
        ?.triage, 'pending')
      const taskInput = { taskId: created.taskId }
      const projected = await support('task_get', taskInput)
      assert.equal(projected.task.supportSources.sources[0].conversationId, conversationId)
      assert.equal(projected.task.supportSources.triage, 'pending')
      const boardOnly = await connect(['boards_read'])
      const shared = (await boardOnly('task_get', taskInput)).task
      assert.equal(shared.supportSources, undefined)
      assert.ok(!JSON.stringify(shared).includes(handoff.reason))
      const assertSummary = async (visible: boolean) => {
        const response = await fetch(origin + '/api/v1/tasks/' + created.taskId)
        assert.equal(response.status, 200, await response.clone().text())
        const rest = (await response.json()).data
        const paired = (await support('task_get', taskInput)).task
        assert.deepEqual(rest.supportSources, paired.supportSources)
        for (const task of [rest, paired]) {
          assert.equal(JSON.stringify(task).includes(handoff.reason), visible, 'report summary visibility')
          assert.equal(JSON.stringify(task.supportSources).includes(handoff.reason), visible)
        }
      }
      await assertSummary(true)
      await prisma.commsMessage.update({ where: { id: message.id }, data: { providerDeletedAt: new Date() } })
      assert.deepEqual(await support('conversation_tickets_list', { conversationId }), linked)
      assert.deepEqual(await get('/tickets'), linked)
      await assertSummary(false)
      const restricted = (await support('task_get', taskInput)).task.supportSources
      assert.deepEqual(restricted, { sources: [], restricted: 1, triage: 'pending' })
      await prisma.commsMessage.update({ where: { id: message.id }, data: { providerDeletedAt: null } })
      await assertSummary(true)
      await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'disconnected' } })
      await assertSummary(false)
      await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
      const reader = await get()
      assert.deepEqual(detail.conversation.streams[0].replyWindow, reader.conversation.streams[0].replyWindow)
      assert.deepEqual(detail.translation, reader.translation)

      const file = await call('attachment_read', { attachmentId: attachment.id, limit: 7 })
      assert.equal((await noClients('attachment_read', { attachmentId: attachment.id })).scope, 'clients_read')
      assert.match(file.content, /continue with offset=7/)
      assert.match((await call('attachment_read', { attachmentId: attachment.id, offset: 7 })).content, / report/)
      assert.equal((await call('attachment_read', { attachmentId: randomUUID() })).code, 'ATTACHMENT_NOT_FOUND')
      assert.equal((await call('attachment_read', { attachmentId: image.id }, PNG)).id, image.id)
      await prisma.attachment.update({ where: { id: image.id }, data: { sizeBytes: BigInt(2 * 1024 * 1024 + 1) } })
      assert.equal((await call('attachment_read', { attachmentId: image.id })).code, 'ATTACHMENT_TOO_LARGE')

      const retry = { messageId: message.id }
      assert.equal((await ro('message_attachments_retry', retry)).scope, 'clients_write')
      assert.deepEqual(await call('message_attachments_retry', retry), { retried: 1 })
      assert.deepEqual(await call('message_attachments_retry', retry), { retried: 0 })
      assert.equal((await get()).messages[0].attachments.find((entry: { fetch: string }) => entry.fetch)?.fetch, 'pending')

      const disposition = { messageId: message.id, expectedRevision: detail.conversation.revision, noReplyNeeded: true }
      assert.equal((await ro('message_disposition_set', disposition)).scope, 'clients_write')
      const marked = await call('message_disposition_set', disposition)
      assert.equal(marked.revision, disposition.expectedRevision + 1)
      assert.equal((await get()).messages[0].replyDisposition, 'no_reply_needed')
      assert.equal((await call('message_disposition_set', { ...disposition, noReplyNeeded: false })).code,
        'CONVERSATION_CHANGED')
      const restored = await call('message_disposition_set', {
        ...disposition, expectedRevision: marked.revision, noReplyNeeded: false,
      })
      assert.equal((await get()).messages[0].replyDisposition, 'needs_reply')

      const claimed = await call('conversation_claim', { conversationId, expectedRevision: restored.revision })
      assert.equal(claimed.revision, restored.revision + 1, JSON.stringify(claimed))
      const resume = { conversationId, expectedRevision: claimed.revision }
      assert.equal((await ro('conversation_automation_resume', resume)).scope, 'clients_send')
      const resumed = await call('conversation_automation_resume', resume)
      const afterResume = await get()
      assert.equal(resumed.revision, claimed.revision + 1)
      assert.equal(afterResume.conversation.assignedUserId, null)
      assert.equal((await call('conversation_automation_resume', resume)).code, 'CONVERSATION_CHANGED')

      const instruction = { conversationId, identityId: identity.id, content: 'Prepare an email about the printer.',
        clientMessageId: randomUUID(), selection: { kind: 'selected', messageIds: [message.id] } }
      assert.equal((await ro('sender_request', instruction)).scope, 'clients_write')
      const prepared = await call('sender_request', instruction)
      assert.ok(prepared.messageId, JSON.stringify(prepared))
      preparedMessageId = prepared.messageId
      assert.deepEqual(await call('sender_request', instruction), prepared)
      assert.equal((await call('sender_request', { ...instruction, content: 'A different request.' })).code, 'SEND_KEY_REUSED')
      assert.ok((await get('/sender?identityId=' + identity.id)).activities
        .some(({ threadId }: { threadId: string }) => threadId === prepared.threadId))

      const record = await prisma.commsRecordEntry.create({ data: { organizationId, teamId, endpointId,
        conversationId, streamId, inboundMessageId: message.id, agentId: agent.id, customerAddress: identity.senderKey,
        kind: 'stage', status: 'awaiting_approval', value: { kind: 'stage', stage: 'Qualified' } } })
      const records = await call('conversation_approvals_get', { conversationId })
      assert.equal((await noClients('conversation_approvals_get', { conversationId })).scope, 'clients_read')
      assert.equal(records.records[0].id, record.id)
      assert.deepEqual(records.records, (await get('/records')).records)
      assert.equal((await call('conversation_approvals_get', { conversationId: randomUUID() })).code, 'NOT_FOUND')

      const thread = await prisma.thread.findUniqueOrThrow({ where: { id: prepared.threadId } })
      const clientRecord = { provider: 'deepcrm', teamId, objectId: 'customers', recordId: 'printer' }
      const proposal = { entryId: record.id, kind: 'stage', conversationId, endpointId,
        endpointLabel: 'Support', provider: 'email', inboundMessageId: message.id,
        value: { kind: 'stage', stage: 'Qualified' }, clientRecord }
      const decision = await prisma.approvalRequest.create({ data: { organizationId, teamId,
        agentId: agent.id, channelId: thread.channelId, requesterId: agent.id, requiredApproverUserId: memberId,
        action: APPROVAL_ACTIONS.clientsRecordApply, reason: 'Review the stage', context: { clientsRecord: proposal },
        continuationToken: randomUUID(), expiresAt: new Date(Date.now() + 120_000) } })
      await prisma.commsRecordEntry.update({ where: { id: record.id },
        data: { approvalRequestId: decision.id } })
      const review = { conversationId, approvalId: decision.id, view: 'proposal' }
      assert.deepEqual(await ro('conversation_approvals_get', review), {
        approvalId: decision.id, proposal, reviewPath: '/comms/conversations/' + conversationId,
      })
      assert.equal((await noClients('conversation_approvals_get', review)).scope, 'clients_read')
      assert.equal((await call('conversation_approvals_get', { ...review, conversationId: randomUUID() })).code, 'NOT_FOUND')
      await prisma.approvalRequest.update({ where: { id: decision.id },
        data: { requiredApproverUserId: fixture.outsiderId } })
      assert.equal((await call('conversation_approvals_get', review)).code, 'NOT_FOUND')
      assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: decision.id } })).status, 'pending')

      const run = await prisma.run.create({ data: { agentId: agent.id, threadId: thread.id, status: 'waiting_approval' } })
      const args = { replyToken: encodeClientsReplyToken({ c: conversationId, s: streamId, m: message.id,
        r: resumed.revision, f: afterResume.conversation.sendFenceRevision }), text: 'Here is the printer guide.' }
      const approval = await prisma.approvalRequest.create({ data: { organizationId, teamId, projectId,
        agentId: agent.id, channelId: thread.channelId, runId: run.id, requesterId: agent.id,
        requiredApproverUserId: memberId, action: 'tool.invoke', reason: 'Review the reply', toolName: 'clients_reply',
        toolCallId: randomUUID(), argsHash: hashJsonValue(args), resumeState: { args },
        continuationToken: randomUUID(), expiresAt: new Date(Date.now() + 120_000) } })
      const { reviewPath, ...preview } = await call('conversation_approvals_get', { view: 'draft', conversationId })
      assert.equal(reviewPath, '/comms/conversations/' + conversationId)
      assert.equal(preview.approvalId, approval.id)
      assert.deepEqual(preview, await get('/draft-approval'))
      await prisma.approvalRequest.update({ where: { id: approval.id },
        data: { requiredApproverUserId: fixture.outsiderId } })
      assert.equal((await call('conversation_approvals_get', { view: 'draft', conversationId, approvalId: approval.id })).code, 'NOT_FOUND')
      assert.equal(await prisma.mailboxSendAction.count({ where: { connectionId: fixture.mailboxId } }), 0)

      const noteKey = randomUUID()
      const noteRevision = () => prisma.commsConversation.findUniqueOrThrow({
        where: { id: conversationId }, select: { revision: true, sendFenceRevision: true },
      })
      const beforeNote = await noteRevision()
      const submitNote = () => addCommsConversationNote(prisma, person, conversationId, 'Checked the print size', noteKey)
      const [firstNote, secondNote] = await Promise.all([submitNote(), submitNote()])
      assert.deepEqual(secondNote, firstNote)
      assert.deepEqual(await submitNote(), firstNote)
      await assert.rejects(addCommsConversationNote(prisma, person, conversationId, 'Changed', noteKey),
        { status: 409, code: 'NOTE_KEY_REUSED' })
      await assert.rejects(addCommsConversationNote(prisma, actor(organizationId, memberId, teamId),
        conversationId, 'Checked the print size', noteKey), { status: 409, code: 'NOTE_KEY_REUSED' })
      assert.deepEqual(await noteRevision(), {
        revision: beforeNote.revision + 1, sendFenceRevision: beforeNote.sendFenceRevision + 1,
      })
      assert.notEqual((await addCommsConversationNote(prisma, person, conversationId, 'Checked the print size', randomUUID())).id,
        firstNote.id)
    } finally {
      await Promise.all(clients.map(client => client.close()))
      await app.close()
      await prisma.queueJob.deleteMany({ where: { OR: [
        { idempotencyKey: { startsWith: 'comms-attachments:' + message.id + ':retry:' } },
        { idempotencyKey: { startsWith: 'comms-agent-wake:' + conversationId + ':' } },
        ...(preparedMessageId ? [{ idempotencyKey: 'orchestrate:' + preparedMessageId }] : []),
      ] } })
    }
  })
})
