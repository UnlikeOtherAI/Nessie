import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  authorizeCommsEndpointReader, ConnectedMailError, listAgentClientChannels,
  sendConnectedMailboxMail, syncCommsMailboxEndpoint,
} from '@nessie/team-admin'

import { registerCustomerCommsEndpointAgentRoutes } from '../src/routes/customer-comms-endpoint-agents.js'
import { registerCustomerCommsEndpointRoutes } from '../src/routes/customer-comms-endpoints.js'
import { loadCommsConversationAccess, visibleCommsEndpointIds } from '../src/services/comms/access.js'
import { commsConversationWhere, resolveCommsConversationScope } from '../src/services/comms/conversation-query.js'
import { findManagedCommsEndpoint } from '../src/services/comms/endpoint-manager.js'

import { actor, enableCommsMonitor, withFixture } from './comms-fixture.js'
import { metaApp, metaRouteDeps, mutation } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('a restricted email channel needs a grant and current team membership to read or manage it', async () => {
  await withFixture(async ({ prisma, organizationId, teamId, memberId, endpointId, conversationId }) => {
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { grantRequired: true } })
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId, userId: memberId } }, data: { role: 'member' },
    })
    const context = actor(organizationId, memberId)
    const member = { ...context, actor: { ...context.actor, roles: ['member'] } }
    const listed = async () => {
      const scope = await resolveCommsConversationScope(prisma, member, teamId)
      if (!scope) return 0
      return prisma.commsConversation.count({
        where: { AND: [commsConversationWhere(scope, {}), { id: conversationId }] },
      })
    }
    assert.equal((await visibleCommsEndpointIds(prisma, member)).includes(endpointId), false)
    assert.equal(await listed(), 0)
    assert.equal(await loadCommsConversationAccess(prisma, member, conversationId), null)
    assert.equal(await findManagedCommsEndpoint(prisma, member, endpointId), null)
    await prisma.commsEndpointGrant.create({
      data: { endpointId, userId: memberId, role: 'manager', grantedByUserId: memberId },
    })
    assert.equal(await listed(), 1)
    assert.equal((await loadCommsConversationAccess(prisma, member, conversationId))?.permissions.canRead, true)
    assert.equal((await findManagedCommsEndpoint(prisma, member, endpointId))?.id, endpointId)
    assert.equal(await authorizeCommsEndpointReader(prisma, endpointId, memberId), 'allowed')
    await prisma.teamMember.delete({ where: { teamId_userId: { teamId, userId: memberId } } })
    assert.equal(await listed(), 0)
    assert.equal(await findManagedCommsEndpoint(prisma, member, endpointId), null)
    assert.equal(await authorizeCommsEndpointReader(prisma, endpointId, memberId), 'denied')
  })
})

databaseTest('an ordinary member enrolls only the verified Clients mailbox they connected', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, teamId, memberId, outsiderId } = fixture
    await prisma.organizationMember.update({
      where: { organizationId_userId: { organizationId, userId: memberId } }, data: { role: 'member' },
    })
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    const connect = (creator: string) => {
      const address = `fixture-${randomUUID()}@example.test`
      return prisma.mailboxConnection.create({ data: {
        organizationId, teamId, address, label: address, username: address, clientsOnly: true,
        createdByUserId: creator, imapHost: 'imap.example.test', imapPort: 993,
        smtpHost: 'smtp.example.test', smtpPort: 587, lastVerifiedAt: new Date(),
      } })
    }
    const [own, other] = await Promise.all([connect(memberId), connect(outsiderId)])
    const app = metaApp()
    const deps = metaRouteDeps(fixture, memberId, ['member'])
    registerCustomerCommsEndpointRoutes(app, deps)
    registerCustomerCommsEndpointAgentRoutes(app, deps)
    try {
      const list = await app.inject({ url: '/api/v1/comms/endpoints' })
      assert.equal(list.statusCode, 200, list.body)
      assert.deepEqual(list.json().data.availableMailboxes.map((mailbox: { id: string }) => mailbox.id), [own.id])
      const enroll = (mailboxConnectionId: string) =>
        app.inject(mutation('POST', '/api/v1/comms/endpoints', { mailboxConnectionId }))
      assert.equal((await enroll(other.id)).statusCode, 404)
      const created = await enroll(own.id)
      assert.equal(created.statusCode, 200, created.body)
      const id = created.json().data.id
      assert.equal((await enroll(own.id)).json().data.id, id)
      const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id }, include: { grants: true } })
      assert.equal(endpoint.grantRequired, true)
      assert.equal(endpoint.status, 'read_only')
      assert.deepEqual(endpoint.grants.map(grant => [grant.userId, grant.role]), [[memberId, 'manager']])
      assert.equal((await visibleCommsEndpointIds(prisma, actor(organizationId, outsiderId))).includes(id), false)
      const agent = await prisma.agent.create({ data: {
        organizationId, teamId, name: 'Mail fixture agent', ownerUserId: memberId, visibility: 'team',
      } })
      const agentsUrl = `/api/v1/comms/endpoints/${id}/agents`
      const assigned = await app.inject(mutation('PUT', `${agentsUrl}/${agent.id}`, { mode: 'draft' }))
      assert.equal(assigned.statusCode, 200, assigned.body)
      const configured = await app.inject({ url: agentsUrl })
      assert.equal(configured.statusCode, 200, configured.body)
      assert.equal(configured.json().data.agents[0]?.authorized, true)
      const scope = { organizationId, teamId, agentId: agent.id }
      assert.deepEqual(await listAgentClientChannels(prisma, scope), [])
      assert.equal((await listAgentClientChannels(prisma, { ...scope, boundEndpointId: id }))[0]?.endpointId, id)
      const agentChannels = await app.inject({ url: `/api/v1/comms/agents/${agent.id}/clients-channels` })
      assert.equal(agentChannels.statusCode, 200, agentChannels.body)
      assert.equal(agentChannels.json().data.channels[0]?.endpointId, id)
      assert.deepEqual(await listAgentClientChannels(prisma, { ...scope, viewerUserId: outsiderId }), [])
    } finally {
      await app.close()
    }
  })
})

databaseTest('team entitlement grants read, responder grant is required for work', async () => {
  await withFixture(async (fixture) => {
    const { prisma, organizationId, memberId, outsiderId, endpointId, conversationId } = fixture
    assert.equal(await loadCommsConversationAccess(
      prisma, actor(organizationId, outsiderId), conversationId,
    ), null, 'org admin outside the team cannot read its conversation')
    const readable = await loadCommsConversationAccess(
      prisma, actor(organizationId, memberId), conversationId,
    )
    assert.equal(readable?.permissions.canRead, true)
    assert.equal(readable?.permissions.canNote, false)
    assert.equal(readable?.permissions.canReply, false)
    await prisma.commsEndpointGrant.create({
      data: {
        endpointId,
        userId: memberId,
        role: 'responder',
        grantedByUserId: memberId,
      },
    })
    const granted = await loadCommsConversationAccess(
      prisma, actor(organizationId, memberId), conversationId,
    )
    assert.equal(granted?.permissions.canNote, true)
    assert.equal(granted?.permissions.canAssign, false)
    assert.equal(granted?.permissions.canReply, false, 'read-only enrollment never sends')
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    assert.equal((await loadCommsConversationAccess(
      prisma, actor(organizationId, memberId), conversationId,
    ))?.permissions.canReply, false, 'a responder must claim the conversation first')
    await prisma.commsConversation.update({
      where: { id: conversationId }, data: { assignedUserId: memberId },
    })
    assert.equal((await loadCommsConversationAccess(
      prisma, actor(organizationId, memberId), conversationId,
    ))?.permissions.canReply, true)
    await prisma.teamMember.delete({
      where: { teamId_userId: { teamId: fixture.teamId, userId: memberId } },
    })
    assert.equal(await loadCommsConversationAccess(
      prisma, actor(organizationId, memberId), conversationId,
    ), null, 'revoking team entitlement removes even an explicit responder grant')
  })
})

databaseTest('enrolled mail rejects legacy send and stale stream fences before SMTP', async () => {
  await withFixture(async (fixture) => {
    const {
      prisma, organizationId, memberId, outsiderId, mailboxId,
      endpointId, streamId, conversationId,
    } = fixture
    const mail = {
      idempotencyKey: randomUUID(),
      to: ['customer@example.test'],
      subject: 'Printer support',
      body: 'Hello',
    }
    const deps = { encryptionSecret: 'unused', threadTokenSecret: 'unused' }
    await assert.rejects(
      sendConnectedMailboxMail(prisma, { organizationId, userId: memberId }, mailboxId, mail, deps),
      (error: unknown) => error instanceof ConnectedMailError && error.code === 'CAPABILITY_UNSUPPORTED',
    )
    await prisma.commsEndpoint.update({ where: { id: endpointId }, data: { status: 'active' } })
    await prisma.commsStream.update({
      where: { id: streamId },
      data: {
        sendClaimId: mail.idempotencyKey,
        sendClaimedAt: new Date(),
        sendClaimFenceRevision: 1,
      },
    })
    await prisma.commsConversation.update({
      where: { id: conversationId },
      data: { sendFenceRevision: 2 },
    })
    await assert.rejects(
      sendConnectedMailboxMail(
        prisma, { organizationId, userId: memberId }, mailboxId, mail, deps,
        { conversationId, streamId, sendFenceRevision: 1,
          authorizeCurrentActor: async () => true },
      ),
      (error: unknown) => error instanceof ConnectedMailError && error.code === 'CAPABILITY_UNSUPPORTED',
    )
    await prisma.commsConversation.update({
      where: { id: conversationId },
      data: { sendFenceRevision: 1, assignedUserId: memberId },
    })
    await assert.rejects(
      sendConnectedMailboxMail(
        prisma, { organizationId, userId: memberId }, mailboxId, mail, deps,
        { conversationId, streamId, sendFenceRevision: 1,
          authorizeCurrentActor: async () => true },
      ),
      (error: unknown) => error instanceof ConnectedMailError && error.code === 'CAPABILITY_UNSUPPORTED',
      'a stream claim without a live responder grant cannot reach SMTP',
    )
    await prisma.commsEndpointGrant.create({ data: {
      endpointId, userId: memberId, role: 'responder', grantedByUserId: memberId,
    } })
    await prisma.commsConversation.update({
      where: { id: conversationId }, data: { assignedUserId: outsiderId },
    })
    await assert.rejects(
      sendConnectedMailboxMail(
        prisma, { organizationId, userId: memberId }, mailboxId, mail, deps,
        { conversationId, streamId, sendFenceRevision: 1,
          authorizeCurrentActor: async () => true },
      ),
      (error: unknown) => error instanceof ConnectedMailError && error.code === 'CAPABILITY_UNSUPPORTED',
      'a granted responder cannot bypass another person’s assignment',
    )
    await prisma.commsConversation.update({
      where: { id: conversationId }, data: { assignedUserId: memberId },
    })
    await assert.rejects(
      sendConnectedMailboxMail(
        prisma, { organizationId, userId: memberId }, mailboxId, mail, deps,
        { conversationId, streamId, sendFenceRevision: 1,
          authorizeCurrentActor: async () => {
            await prisma.commsEndpoint.update({
              where: { id: endpointId }, data: { status: 'disconnected' },
            })
            return true
          } },
      ),
      (error: unknown) => error instanceof ConnectedMailError && error.code === 'CAPABILITY_UNSUPPORTED',
      'account disable during live authorization is checked after the await',
    )
    await prisma.commsEndpoint.update({
      where: { id: endpointId }, data: { status: 'active' },
    })
    await assert.rejects(
      sendConnectedMailboxMail(
        prisma, { organizationId, userId: memberId }, mailboxId, mail, deps,
        { conversationId, streamId, sendFenceRevision: 1,
          authorizeCurrentActor: async () => {
            await prisma.commsEndpointGrant.delete({
              where: { endpointId_userId: { endpointId, userId: memberId } },
            })
            return true
          } },
      ),
      (error: unknown) => error instanceof ConnectedMailError && error.code === 'CAPABILITY_UNSUPPORTED',
      'grant revoke during live authorization is checked after the await',
    )
    await prisma.commsEndpoint.delete({ where: { id: endpointId } })
    await assert.rejects(
      sendConnectedMailboxMail(
        prisma, { organizationId, userId: memberId }, mailboxId, mail, deps,
        { conversationId, streamId, sendFenceRevision: 1,
          authorizeCurrentActor: async () => true },
      ),
      (error: unknown) => error instanceof ConnectedMailError && error.code === 'CAPABILITY_UNSUPPORTED',
      'a removed endpoint cannot fall back to a legacy mailbox send',
    )
    assert.equal(await prisma.mailboxSendAction.count({
      where: { connectionId: mailboxId },
    }), 0, 'no SMTP action is created for a stale fence')
  })
})

databaseTest('history refresh dedupes replay and keeps out-of-order mail imported without reply obligations', async () => {
  await withFixture(async (fixture) => {
    await enableCommsMonitor(fixture)
    const { prisma, organizationId, memberId, endpointId } = fixture
    const later = new Date(Date.now() - 3_600_000)
    const earlier = new Date(later.getTime() - 3_600_000)
    let page = 0
    const dates = [later, earlier]
    const deps = {
      encryptionSecret: 'unused',
      threadTokenSecret: 'unused',
      authorizeRead: async () => 'allowed' as const,
      listThreads: (async () => ({
        items: [{
          id: 'existing-thread',
          from: 'customer@example.test',
          subject: 'Printer support',
          snippet: 'Need help',
          receivedAt: dates[page]!.toISOString(),
          unread: true,
          hasAttachments: false,
          messageCount: 1,
        }],
        ...(page === 0 ? { nextCursor: 'older-page' } : {}),
      })) as typeof import('@nessie/team-admin').listConnectedMailThreads,
      readThread: (async () => ({
        id: 'existing-thread',
        earlierMessagesMayExist: page === 1,
        messages: [{
          id: `remote-${page}`,
          messageId: `remote-${page}@example.test`,
          threadId: 'existing-thread',
          from: 'customer@example.test',
          to: ['help@example.test'],
          cc: [],
          subject: 'Printer support',
          receivedAt: dates[page]!.toISOString(),
          body: 'Need help with printer',
          bodyFormat: 'text',
          blockedRemoteContent: false,
          attachments: [],
          inReplyTo: null,
        }],
      })) as typeof import('@nessie/team-admin').readConnectedMailConversation,
    }
    await syncCommsMailboxEndpoint(prisma, {
      endpointId, organizationId, actorUserId: memberId, history: true, monitorOnly: true,
    }, deps)
    page = 1
    await syncCommsMailboxEndpoint(prisma, {
      endpointId, organizationId, actorUserId: memberId, history: true, monitorOnly: true,
    }, deps)
    const conversation = await prisma.commsConversation.findUniqueOrThrow({
      where: { id: fixture.conversationId },
    })
    assert.equal(conversation.oldestNeedsReplyAt, null)
    assert.equal(conversation.latestMessageAt?.getTime(), later.getTime())
    assert.equal(await prisma.commsMessage.count({
      where: { conversationId: fixture.conversationId },
    }), 2)
    assert.equal(await prisma.commsMessage.count({ where: {
      conversationId: fixture.conversationId, importedAt: { not: null },
    } }), 2, 'explicit history does not create fresh reply obligations')
    const endpoint = await prisma.commsEndpoint.findUniqueOrThrow({
      where: { id: endpointId },
    })
    assert.equal(endpoint.historyTruncated, true)
    assert.equal(endpoint.historyCompleteAt, null, 'a capped provider thread is incomplete')
    await syncCommsMailboxEndpoint(prisma, {
      endpointId, organizationId, actorUserId: memberId, history: false, monitorOnly: true,
    }, deps)
    assert.equal(await prisma.commsMessage.count({
      where: { conversationId: fixture.conversationId },
    }), 2, 'replaying the same provider message cannot duplicate it')
  })
})

databaseTest('provider replay reconciles an uncertain reply without a second send', async () => {
  await withFixture(async (fixture) => {
    await enableCommsMonitor(fixture)
    const {
      prisma, endpointId, streamId, conversationId, organizationId, memberId, mailboxId,
    } = fixture
    const mailbox = await prisma.mailboxConnection.findUniqueOrThrow({
      where: { id: fixture.mailboxId }, select: { address: true },
    })
    const key = randomUUID()
    const tiedAt = new Date(Date.now() - 60_000)
    const inbound = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'Please help',
      providerMessageId: 'inbound-1', rfcMessageId: 'inbound-1@example.test',
      occurredAt: tiedAt, replyClaimId: key,
    } })
    const outgoing = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', body: 'We can help',
      clientRequestId: key, replyToMessageId: inbound.id,
      occurredAt: new Date(), deliveryState: 'delivery_unknown',
    } })
    const action = await prisma.mailboxSendAction.create({ data: {
      id: randomUUID(), organizationId, ownerUserId: memberId,
      connectionId: mailboxId, clientRequestId: key,
      contentFingerprint: 'provider-replay-fixture',
      messageId: 'nessie-uncertain@example.test', state: 'delivery_unknown',
    } })
    const later = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'One more thing',
      providerMessageId: 'inbound-later', rfcMessageId: 'later@example.test',
      occurredAt: tiedAt,
    } })
    await prisma.commsConversation.update({
      where: { id: conversationId },
      data: { oldestNeedsReplyAt: inbound.occurredAt, state: 'needs_reply' },
    })
    await prisma.commsStream.update({
      where: { id: streamId },
      data: { sendClaimId: key, sendClaimFenceRevision: 1, sendClaimedAt: new Date() },
    })
    const replay = () => syncCommsMailboxEndpoint(prisma, {
      endpointId, organizationId, actorUserId: memberId, history: false, monitorOnly: true,
    }, {
      encryptionSecret: 'unused', threadTokenSecret: 'unused',
      authorizeRead: async () => 'allowed' as const,
      listThreads: (async () => ({ items: [{
        id: 'existing-thread', from: mailbox.address, subject: 'Printer support',
        snippet: 'We can help', receivedAt: new Date().toISOString(),
        unread: false, hasAttachments: false, messageCount: 1,
      }] })) as typeof import('@nessie/team-admin').listConnectedMailThreads,
      readThread: (async () => ({
        id: 'existing-thread', earlierMessagesMayExist: false,
        messages: [{
          id: 'provider-outbound-1', messageId: 'nessie-uncertain@example.test',
          threadId: 'existing-thread', from: mailbox.address,
          to: ['customer@example.test'], cc: [], subject: 'Printer support',
          receivedAt: new Date().toISOString(), body: 'We can help', bodyFormat: 'text',
          blockedRemoteContent: false, attachments: [], inReplyTo: 'inbound-1@example.test',
        }],
      })) as typeof import('@nessie/team-admin').readConnectedMailConversation,
    })
    await replay()
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({ where: { id: outgoing.id } })).deliveryState,
      'delivery_unknown', 'From and Message-ID alone do not prove provider acceptance')
    await prisma.mailboxSendAction.update({ where: { id: action.id }, data: { state: 'sent', sentAt: new Date() } })
    await replay()
    const settled = await prisma.commsMessage.findUniqueOrThrow({ where: { id: outgoing.id } })
    assert.equal(settled.deliveryState, 'sent')
    assert.equal(settled.providerMessageId, 'provider-outbound-1')
    assert.equal(settled.rfcMessageId, action.messageId)
    assert.equal((await prisma.mailboxSendAction.findUniqueOrThrow({
      where: { id: action.id },
    })).state, 'sent')
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({
      where: { id: inbound.id },
    })).repliedAt !== null, true)
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({
      where: { id: later.id },
    })).repliedAt, null, 'a tied-timestamp arrival after claim is still owed a reply')
    const conversation = await prisma.commsConversation.findUniqueOrThrow({
      where: { id: conversationId },
    })
    assert.equal(conversation.oldestNeedsReplyAt?.getTime(), tiedAt.getTime())
    assert.equal(conversation.state, 'needs_reply')
    assert.equal((await prisma.commsStream.findUniqueOrThrow({ where: { id: streamId } })).sendClaimId, null)
    assert.equal(await prisma.commsMessage.count({ where: { conversationId } }), 3)
  })
})

databaseTest('late provider echo preserves a newer no-reply resolution', async () => {
  await withFixture(async (fixture) => {
    await enableCommsMonitor(fixture)
    const {
      prisma, endpointId, streamId, conversationId, organizationId, memberId, mailboxId,
    } = fixture
    const key = randomUUID()
    const occurredAt = new Date(Date.now() - 60_000)
    const inbound = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'Resolved by phone',
      providerMessageId: 'echo-resolved-inbound', occurredAt,
      replyClaimId: key, noReplyNeededAt: new Date(),
    } })
    await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', body: 'Follow-up',
      clientRequestId: key, replyToMessageId: inbound.id,
      deliveryState: 'delivery_unknown', occurredAt: new Date(),
    } })
    await prisma.commsStream.update({ where: { id: streamId }, data: {
      sendClaimId: key, sendClaimFenceRevision: 1, sendClaimedAt: new Date(),
    } })
    await prisma.commsConversation.update({ where: { id: conversationId }, data: {
      state: 'resolved', resolutionOutcome: 'no_action_required', sendFenceRevision: 2,
    } })
    const action = await prisma.mailboxSendAction.create({ data: {
      id: randomUUID(), organizationId, ownerUserId: memberId,
      connectionId: mailboxId, clientRequestId: key,
      contentFingerprint: 'resolved-echo-fixture',
      messageId: `nessie-${key}@example.test`, state: 'delivery_unknown',
    } })
    const mailbox = await prisma.mailboxConnection.findUniqueOrThrow({
      where: { id: mailboxId }, select: { address: true },
    })
    await syncCommsMailboxEndpoint(prisma, {
      endpointId, organizationId, actorUserId: memberId, history: false, monitorOnly: true,
    }, {
      encryptionSecret: 'unused', threadTokenSecret: 'unused',
      authorizeRead: async () => 'allowed' as const,
      listThreads: (async () => ({ items: [{
        id: 'existing-thread', from: mailbox.address, subject: 'Printer support',
        snippet: 'Follow-up', receivedAt: new Date().toISOString(),
        unread: false, hasAttachments: false, messageCount: 1,
      }] })) as typeof import('@nessie/team-admin').listConnectedMailThreads,
      readThread: (async () => ({
        id: 'existing-thread', earlierMessagesMayExist: false,
        messages: [{
          id: 'echo-resolved-outbound', messageId: action.messageId,
          threadId: 'existing-thread', from: mailbox.address,
          to: ['customer@example.test'], cc: [], subject: 'Printer support',
          receivedAt: new Date().toISOString(), body: 'Follow-up', bodyFormat: 'text',
          blockedRemoteContent: false, attachments: [], inReplyTo: null,
        }],
      })) as typeof import('@nessie/team-admin').readConnectedMailConversation,
    })
    const conversation = await prisma.commsConversation.findUniqueOrThrow({
      where: { id: conversationId },
    })
    assert.equal(conversation.state, 'resolved')
    assert.equal(conversation.resolutionOutcome, 'no_action_required')
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({
      where: { id: inbound.id },
    })).repliedAt, null)
  })
})
