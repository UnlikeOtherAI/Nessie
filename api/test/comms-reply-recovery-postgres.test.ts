import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { recoverCommsReply } from '@nessie/team-admin'

import { withFixture } from './comms-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('stale no-action reply fails safely and releases only its claimed obligations', async () => {
  await withFixture(async ({ prisma, streamId, conversationId }) => {
    const key = randomUUID()
    const old = new Date(Date.now() - 180_000)
    const inbound = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'Help',
      providerMessageId: 'old-inbound', occurredAt: old, replyClaimId: key,
    } })
    const pending = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', body: 'Answer',
      clientRequestId: key, replyToMessageId: inbound.id,
      deliveryState: 'pending', occurredAt: old, createdAt: old,
    } })
    await prisma.commsStream.update({ where: { id: streamId }, data: {
      sendClaimId: key, sendClaimedAt: old, sendClaimFenceRevision: 1,
    } })
    assert.equal(await recoverCommsReply(prisma, key), 'failed')
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({
      where: { id: pending.id },
    })).deliveryState, 'failed')
    const owing = await prisma.commsMessage.findUniqueOrThrow({ where: { id: inbound.id } })
    assert.equal(owing.replyClaimId, null)
    assert.equal(owing.repliedAt, null)
    assert.equal((await prisma.commsStream.findUniqueOrThrow({
      where: { id: streamId },
    })).sendClaimId, null)
  })
})

databaseTest('detached mailbox makes an unresolved reply unknown and keeps its claim', async () => {
  await withFixture(async ({ prisma, endpointId, streamId, conversationId }) => {
    const key = randomUUID()
    const old = new Date(Date.now() - 180_000)
    const inbound = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'Help',
      providerMessageId: 'detached-inbound', occurredAt: old, replyClaimId: key,
    } })
    await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', body: 'Answer',
      clientRequestId: key, replyToMessageId: inbound.id,
      deliveryState: 'pending', occurredAt: old, createdAt: old,
    } })
    await prisma.commsStream.update({ where: { id: streamId }, data: {
      sendClaimId: key, sendClaimedAt: old, sendClaimFenceRevision: 1,
    } })
    await prisma.commsEndpoint.update({
      where: { id: endpointId }, data: { mailboxConnectionId: null },
    })
    assert.equal(await recoverCommsReply(prisma, key), 'delivery_unknown')
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({
      where: { clientRequestId: key },
    })).deliveryState, 'delivery_unknown')
    assert.equal((await prisma.commsStream.findUniqueOrThrow({
      where: { id: streamId },
    })).sendClaimId, key)
  })
})

databaseTest('a sent action recovers a crashed pending reply without sending again', async () => {
  await withFixture(async ({
    prisma, organizationId, memberId, mailboxId, streamId, conversationId,
  }) => {
    const key = randomUUID()
    const occurredAt = new Date(Date.now() - 180_000)
    const inbound = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'Help',
      providerMessageId: 'recover-old', occurredAt, replyClaimId: key,
    } })
    await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', body: 'Answer',
      clientRequestId: key, replyToMessageId: inbound.id,
      deliveryState: 'pending', occurredAt, createdAt: occurredAt,
    } })
    const later = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'Another question',
      providerMessageId: 'recover-later', occurredAt,
    } })
    const dismissed = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'No answer needed',
      providerMessageId: 'recover-dismissed', occurredAt, replyClaimId: key,
      noReplyNeededAt: new Date(),
    } })
    await prisma.commsStream.update({ where: { id: streamId }, data: {
      sendClaimId: key, sendClaimedAt: occurredAt, sendClaimFenceRevision: 1,
    } })
    const action = await prisma.mailboxSendAction.create({ data: {
      id: randomUUID(), organizationId, ownerUserId: memberId,
      connectionId: mailboxId, clientRequestId: key,
      contentFingerprint: 'recover-fixture', messageId: `nessie-${key}@example.test`,
      state: 'sent', sentAt: new Date(),
    } })
    assert.equal(await recoverCommsReply(prisma, key), 'sent')
    assert.equal(await recoverCommsReply(prisma, key), 'sent')
    const outgoing = await prisma.commsMessage.findUniqueOrThrow({
      where: { clientRequestId: key },
    })
    assert.equal(outgoing.sendActionId, action.id)
    assert.equal(outgoing.rfcMessageId, action.messageId)
    assert.equal(outgoing.deliveryState, 'sent')
    assert.notEqual((await prisma.commsMessage.findUniqueOrThrow({
      where: { id: inbound.id },
    })).repliedAt, null)
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({
      where: { id: later.id },
    })).repliedAt, null)
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({
      where: { id: dismissed.id },
    })).repliedAt, null, 'an explicit no-reply disposition remains authoritative')
  })
})

databaseTest('late send completion preserves a newer explicit resolution', async () => {
  await withFixture(async ({
    prisma, organizationId, memberId, mailboxId, streamId, conversationId,
  }) => {
    const key = randomUUID()
    const old = new Date(Date.now() - 180_000)
    const inbound = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'Resolved by phone',
      providerMessageId: 'late-resolution-inbound', occurredAt: old,
      replyClaimId: key, noReplyNeededAt: new Date(),
    } })
    await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', body: 'Follow-up',
      clientRequestId: key, replyToMessageId: inbound.id,
      deliveryState: 'pending', occurredAt: old, createdAt: old,
    } })
    await prisma.commsStream.update({ where: { id: streamId }, data: {
      sendClaimId: key, sendClaimFenceRevision: 1, sendClaimedAt: old,
    } })
    await prisma.commsConversation.update({ where: { id: conversationId }, data: {
      state: 'resolved', resolutionOutcome: 'no_action_required', sendFenceRevision: 2,
    } })
    await prisma.mailboxSendAction.create({ data: {
      id: randomUUID(), organizationId, ownerUserId: memberId,
      connectionId: mailboxId, clientRequestId: key,
      contentFingerprint: 'late-resolution-fixture',
      messageId: `nessie-${key}@example.test`, state: 'sent', sentAt: new Date(),
    } })
    assert.equal(await recoverCommsReply(prisma, key), 'sent')
    const conversation = await prisma.commsConversation.findUniqueOrThrow({
      where: { id: conversationId },
    })
    assert.equal(conversation.state, 'resolved')
    assert.equal(conversation.resolutionOutcome, 'no_action_required')
    assert.equal(conversation.revision, 2, 'settlement invalidates stale UI revisions')
    assert.equal((await prisma.commsMessage.findUniqueOrThrow({
      where: { id: inbound.id },
    })).repliedAt, null)
  })
})

databaseTest('a newer snooze survives settlement with a later unanswered inbound', async () => {
  await withFixture(async ({
    prisma, organizationId, memberId, mailboxId, streamId, conversationId,
  }) => {
    const key = randomUUID()
    const old = new Date(Date.now() - 180_000)
    const claimed = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'First question',
      providerMessageId: 'snooze-first', occurredAt: old, replyClaimId: key,
    } })
    await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'Later question',
      providerMessageId: 'snooze-later', occurredAt: old,
    } })
    await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', body: 'Answer',
      clientRequestId: key, replyToMessageId: claimed.id,
      deliveryState: 'pending', occurredAt: old, createdAt: old,
    } })
    await prisma.commsStream.update({ where: { id: streamId }, data: {
      sendClaimId: key, sendClaimFenceRevision: 1, sendClaimedAt: old,
    } })
    const snoozedUntil = new Date(Date.now() + 3_600_000)
    await prisma.commsConversation.update({ where: { id: conversationId }, data: {
      state: 'snoozed', snoozedUntil, sendFenceRevision: 2,
    } })
    await prisma.mailboxSendAction.create({ data: {
      id: randomUUID(), organizationId, ownerUserId: memberId,
      connectionId: mailboxId, clientRequestId: key,
      contentFingerprint: 'snooze-fixture',
      messageId: `nessie-${key}@example.test`, state: 'sent', sentAt: new Date(),
    } })
    assert.equal(await recoverCommsReply(prisma, key), 'sent')
    const conversation = await prisma.commsConversation.findUniqueOrThrow({
      where: { id: conversationId },
    })
    assert.equal(conversation.state, 'snoozed')
    assert.equal(conversation.snoozedUntil?.getTime(), snoozedUntil.getTime())
    assert.equal(conversation.oldestNeedsReplyAt?.getTime(), old.getTime())
  })
})

databaseTest('late send completion clears an empty Needs reply after owner handoff', async () => {
  await withFixture(async ({
    prisma, organizationId, memberId, mailboxId, streamId, conversationId,
  }) => {
    const key = randomUUID()
    const old = new Date(Date.now() - 180_000)
    const inbound = await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'inbound', body: 'Help',
      providerMessageId: 'handoff-inbound', occurredAt: old, replyClaimId: key,
    } })
    await prisma.commsMessage.create({ data: {
      conversationId, streamId, kind: 'outbound', body: 'Answer',
      clientRequestId: key, replyToMessageId: inbound.id,
      deliveryState: 'pending', occurredAt: old, createdAt: old,
    } })
    await prisma.commsStream.update({ where: { id: streamId }, data: {
      sendClaimId: key, sendClaimFenceRevision: 1, sendClaimedAt: old,
    } })
    await prisma.commsConversation.update({ where: { id: conversationId }, data: {
      state: 'needs_reply', sendFenceRevision: 2, oldestNeedsReplyAt: old,
    } })
    await prisma.mailboxSendAction.create({ data: {
      id: randomUUID(), organizationId, ownerUserId: memberId,
      connectionId: mailboxId, clientRequestId: key,
      contentFingerprint: 'owner-handoff-fixture',
      messageId: `nessie-${key}@example.test`, state: 'sent', sentAt: new Date(),
    } })
    assert.equal(await recoverCommsReply(prisma, key), 'sent')
    const conversation = await prisma.commsConversation.findUniqueOrThrow({
      where: { id: conversationId },
    })
    assert.equal(conversation.oldestNeedsReplyAt, null)
    assert.equal(conversation.state, 'waiting_on_customer')
  })
})
