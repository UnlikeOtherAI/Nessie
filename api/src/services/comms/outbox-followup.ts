import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, OutboxFollowupInput } from '@nessie/schemas'
import { outboxAddress, outboxMessageFor } from '@nessie/team-admin'
import { loadCommsConversationAccess } from './access.js'
import { CommsReplyFailure } from './reply.js'

const missing = () => new CommsReplyFailure(404, 'NOT_FOUND', 'Conversation not found')
const changed = () => new CommsReplyFailure(409, 'REPLY_CONTEXT_CHANGED', 'Review the latest customer message')
const unavailable = () => new CommsReplyFailure(409, 'REPLY_UNAVAILABLE', 'This account cannot prepare a reply')

export const prepareHumanOutboxFollowup = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, conversationId: string, input: OutboxFollowupInput,
): Promise<{ id: string }> => {
  const { organizationId, teamId } = actor.tenant
  if (actor.actor.actorType !== 'user' || !teamId) throw missing()
  const preparedByUserId = actor.actor.actorId
  const digest = createHash('sha256').update(JSON.stringify([conversationId, input.streamId,
    input.inReplyToMessageId, input.expectedRevision, input.expectedSendFenceRevision,
    input.message.body, input.message.subject ?? null])).digest('hex')

  return prisma.$transaction(async (tx) => {
    // Take the intake/dispatch locks in their usual order. A draft records the
    // reviewed fence but leaves the reply claim and conversation revision alone.
    const link = await tx.commsConversationStream.findFirst({ where: { conversationId, streamId: input.streamId,
      stream: { endpoint: { teamId, organizationId } } }, select: { stream: { select: { endpointId: true } } } })
    if (!link) throw missing()
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${link.stream.endpointId}))`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.streamId}))`
    await tx.$queryRaw`SELECT id FROM comms_conversations WHERE id = ${conversationId}::uuid FOR UPDATE`

    // Keys belong to one person in one team, even across conversations.
    const prepareKey = input.idempotencyKey.toLowerCase()
    const lockKey = `outbox:prepare:${teamId}:${preparedByUserId}:${prepareKey}`
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`

    const access = await loadCommsConversationAccess(tx, actor, conversationId)
    if (!access?.permissions.canReply) throw missing()
    const { conversation } = access
    const stream = conversation.streams.find(({ streamId }) => streamId === input.streamId)?.stream
    if (!stream || stream.endpointId !== link.stream.endpointId) throw changed()
    const { endpoint } = stream
    const channel = endpoint.provider
    if (endpoint.teamId !== teamId || endpoint.status !== 'active' || (channel !== 'sms' && channel !== 'email')) {
      throw unavailable()
    }
    if (channel === 'email' && (endpoint.mailboxConnection?.status !== 'active'
      || endpoint.mailboxConnection.teamId !== teamId || endpoint.mailboxConnection.organizationId !== organizationId)) {
      throw unavailable()
    }
    if (channel === 'sms' && !endpoint.smsAllocations.some(({ number }) =>
      number.status === 'active' && number.routingReady && number.registrationReady)) throw unavailable()

    const existing = await tx.outboxItem.findUnique({ where: {
      teamId_preparedByUserId_prepareKey: { teamId, preparedByUserId, prepareKey },
    }, select: { id: true, prepareDigest: true } })
    if (existing) {
      if (existing.prepareDigest !== digest) {
        throw new CommsReplyFailure(409, 'PREPARE_KEY_REUSED', 'This draft request changed')
      }
      return { id: existing.id }
    }

    if (conversation.awaitingFirstReply || conversation.revision !== input.expectedRevision
      || conversation.sendFenceRevision !== input.expectedSendFenceRevision || stream.sendClaimId) throw changed()
    const latest = await tx.commsMessage.findFirst({ where: { conversationId, streamId: input.streamId, kind: 'inbound' },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      select: { id: true, rfcMessageId: true, providerDeletedAt: true, replyClaimId: true } })
    if (latest?.id !== input.inReplyToMessageId || latest.providerDeletedAt || latest.replyClaimId
      || (channel === 'email' && !latest.rfcMessageId)) throw changed()
    const address = outboxAddress(channel, stream.customerAddress)
    if (!address) throw unavailable()
    const words = outboxMessageFor(channel, { body: input.message.body,
      subject: input.message.subject ?? (stream.subject || conversation.topic) })
    return tx.outboxItem.create({ data: {
      organizationId, teamId, endpointId: endpoint.id, channel, preparedByUserId, prepareKey, prepareDigest: digest,
      recipientAddress: address, recipientName: stream.customerDisplayName ?? address, reason: '', ...words,
      contentAuthorId: preparedByUserId, contentAuthorKind: 'person', contentSavedAt: new Date(),
      followupConversationId: conversationId, followupStreamId: input.streamId,
      followupAnchorMessageId: latest.id, followupConversationRevision: input.expectedRevision,
      followupSendFenceRevision: input.expectedSendFenceRevision,
    }, select: { id: true } })
  })
}
