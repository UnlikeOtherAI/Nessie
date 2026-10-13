import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import {
  ConnectedMailError, sendConnectedMailboxMail, syncCommsMailboxEndpoint,
} from '@nessie/team-admin'

import { loadCommsConversationAccess } from '../src/services/comms/access.js'

import { actor, enableCommsMonitor, withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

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
    await syncCommsMailboxEndpoint(prisma, {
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
