import { OPERATION_RECEIPT_SCOPE } from '@nessie/db'
import { commsEndpointAudienceWhere } from '@nessie/runtime'
import { humanMayDispatchReply } from '../comms-human-reply.js'
import type { OutboxItem, Prisma } from '@prisma/client'
import { newsletterSkippedEmails } from '../newsletter-suppression.js'
import { isPrivateOutboxBinding, PRIVATE_OUTBOX_PREFIX } from './private-email-senders.js'
import { OutboxError } from './errors.js'
import { latestOutboxReplyAnchor } from './reply-anchor.js'

type Binding = Pick<OutboxItem, 'followupConversationId' | 'followupStreamId' | 'followupAnchorMessageId'
  | 'followupConversationRevision' | 'followupSendFenceRevision'>

export function outboxReplyBinding(row: Binding) {
  if (!row.followupConversationId) return null
  if (!row.followupStreamId || !row.followupAnchorMessageId || row.followupConversationRevision === null
    || row.followupSendFenceRevision === null) throw changed()
  return { conversationId: row.followupConversationId, streamId: row.followupStreamId,
    inReplyToMessageId: row.followupAnchorMessageId, expectedRevision: row.followupConversationRevision,
    expectedSendFenceRevision: row.followupSendFenceRevision }
}

const changed = () => new OutboxError('OUTBOX_REVISION_CONFLICT', 'Review the updated conversation before sending')

/** Capture the exact stream and fences when an agent prepares a second message for review. */
export async function prepareOutboxReplyBinding(tx: Prisma.TransactionClient, scope: {
  organizationId: string; teamId: string; channel: string; endpointId: string; readableEndpointIds?: readonly string[]
}, recipient: string, messageId: string): Promise<Binding | null> {
  const endpoint = { id: scope.endpointId, organizationId: scope.organizationId, teamId: scope.teamId }
  const visible = [...(scope.readableEndpointIds ?? [scope.endpointId])]
  const target = await tx.commsMessage.findFirst({ where: {
    id: messageId, stream: { endpoint }, providerDeletedAt: null, conversation: {
      organizationId: scope.organizationId,
      streams: { every: { stream: { endpoint: { ...endpoint, id: { in: visible } } } } },
    },
  }, select: { conversation: { select: { id: true, revision: true, sendFenceRevision: true } },
    stream: { select: { id: true, customerAddress: true } } } })
  if (!target?.stream) return null
  const { conversation, stream } = target
  const address = scope.channel === 'apple_business' ? stream.customerAddress : stream.customerAddress.trim().toLowerCase()
  if (address !== recipient) return null
  const anchor = await resolveOutboxFollowupAnchor(tx, { conversationId: conversation.id, streamId: stream.id,
    channel: scope.channel })
  if (anchor?.id !== messageId) return null
  return { followupConversationId: conversation.id, followupStreamId: stream.id, followupAnchorMessageId: messageId,
    followupConversationRevision: conversation.revision, followupSendFenceRevision: conversation.sendFenceRevision }
}

/** Used by the authorised prepare/read route and by the final send admission. */
export async function resolveOutboxFollowupAnchor(db: Prisma.TransactionClient, input: {
  conversationId: string; streamId: string; channel: string
}) {
  if (input.channel !== 'email' && input.channel !== 'sms' && input.channel !== 'apple_business') return null
  const scope = { conversationId: input.conversationId, streamId: input.streamId, providerDeletedAt: null }
  const orderBy = [{ occurredAt: 'desc' }, { id: 'desc' }] satisfies Prisma.CommsMessageOrderByWithRelationInput[]
  const select = { id: true, kind: true, rfcMessageId: true } as const
  const inbound = await latestOutboxReplyAnchor(db, input.conversationId, input.streamId, input.channel)
  if (inbound || input.channel === 'apple_business') return inbound
  const prior = await db.commsMessage.findFirst({ where: { ...scope, kind: 'outbound', deliveryState: 'sent',
    ...(input.channel === 'sms' ? { providerMessageId: { not: null } } : {}) },
    orderBy, select: { ...select, sendActionId: true, providerMessageId: true, dispatchedAt: true,
      clientRequestId: true,
      stream: { select: { endpoint: { select: {
        mailboxConnectionId: true,
        gmailConnectionId: true,
        externalAccountId: true,
      } } } } } })
  if (!prior) return null
  if (input.channel === 'email') {
    const endpoint = prior.stream?.endpoint
    const connectionId = endpoint?.mailboxConnectionId
    const isPrivateOutbox = Boolean(endpoint?.externalAccountId && isPrivateOutboxBinding(endpoint.externalAccountId))
    if ((endpoint?.gmailConnectionId || isPrivateOutbox)
      && prior.providerMessageId && prior.dispatchedAt && prior.clientRequestId && prior.rfcMessageId) return prior
    if (isPrivateOutbox && prior.sendActionId && prior.rfcMessageId && await db.mailboxSendAction.count({
      where: { id: prior.sendActionId, messageId: prior.rfcMessageId, state: 'sent' },
    }) > 0) return prior
    if (!connectionId || !prior.sendActionId || !prior.rfcMessageId || !await db.mailboxSendAction.count({
      where: { connectionId, id: prior.sendActionId, messageId: prior.rfcMessageId, state: 'sent' },
    })) return null
  }
  return { id: prior.id, kind: prior.kind, rfcMessageId: prior.rfcMessageId }
}

/** Repeated under the channel locks at claim and dispatch. A channel claim advances revision once. */
export async function checkOutboxReply(tx: Prisma.TransactionClient, input: {
  binding: NonNullable<ReturnType<typeof outboxReplyBinding>>
  endpointId: string; teamId: string; organizationId: string; userId: string
  channel: string; primary: string; recipients: readonly string[]
  channelClaimed?: boolean
}) {
  const { binding, channelClaimed } = input
  const scope = { conversationId: binding.conversationId, streamId: binding.streamId }
  const stream = await tx.commsStream.findFirst({ where: { id: scope.streamId, endpointId: input.endpointId,
    ...(input.channel === 'apple_business' ? { appleClosedAt: null } : {}),
    endpoint: { teamId: input.teamId, organizationId: input.organizationId, status: 'active',
      ...(input.channel === 'email' ? { provider: 'email', OR: [
        { mailboxConnection: { status: 'active', teamId: input.teamId } },
        { audience: 'team', gmailConnection: { status: 'active', teamId: input.teamId } },
        { externalAccountId: { startsWith: PRIVATE_OUTBOX_PREFIX }, personalOwnerUserId: input.userId },
      ] }
        : { provider: input.channel === 'apple_business' ? 'apple_business' : 'sms' }) },
    conversations: { some: { conversationId: scope.conversationId, conversation: {
      organizationId: input.organizationId,
      revision: binding.expectedRevision + (channelClaimed ? 1 : 0),
        sendFenceRevision: binding.expectedSendFenceRevision,
      streams: { every: { stream: { endpoint: { organizationId: input.organizationId, teamId: input.teamId,
        ...commsEndpointAudienceWhere(input.userId) } } } },
    } } } }, select: { customerAddress: true, conversations: { where: { conversationId: scope.conversationId },
      select: { conversation: { select: { assignedUserId: true } } } } } })
  if (!stream || !await humanMayDispatchReply(tx, input.endpointId, input.userId,
    stream.conversations[0]?.conversation.assignedUserId ?? null)
    || (input.channel === 'apple_business' ? stream.customerAddress !== input.primary
      : stream.customerAddress.toLowerCase() !== input.primary.toLowerCase())) throw changed()
  const anchor = await resolveOutboxFollowupAnchor(tx, { ...scope, channel: input.channel })
  if (anchor?.id !== binding.inReplyToMessageId) throw changed()
  if (input.channel === 'email' && (await newsletterSkippedEmails(tx, { emails: input.recipients,
    listId: null, teamId: input.teamId })).size) {
    throw new OutboxError('OUTBOX_RECIPIENTS_INVALID', 'An email recipient has unsubscribed or bounced')
  }
  if (input.channel === 'sms') {
    const activeAllocations = await tx.smsAllocation.findMany({
      where: { endpointId: input.endpointId, endedAt: null },
      select: { numberId: true },
    })
    if (activeAllocations.length > 0 && await tx.operationReceipt.count({
      where: {
        scopeKind: OPERATION_RECEIPT_SCOPE.SMS_OPT_OUT,
        scopeId: { in: activeAllocations.map((allocation) => allocation.numberId) },
        operationKey: input.primary,
        status: 'opted_out',
      },
    })) {
      throw new OutboxError('OUTBOX_RECIPIENTS_INVALID', 'This number opted out of text messages')
    }
  }
}

export async function checkReviewedFollowup(tx: Prisma.TransactionClient, row: Binding & {
  teamId: string; organizationId: string; channel: string; recipientAddress: string
}, userId: string, endpointId: string, recipients?: { to: string[]; cc: string[] }) {
  const binding = outboxReplyBinding(row)
  if (binding) await checkOutboxReply(tx, { binding, endpointId, teamId: row.teamId, organizationId: row.organizationId,
    userId, channel: row.channel, primary: recipients?.to[0] ?? row.recipientAddress,
    recipients: recipients ? [...recipients.to, ...recipients.cc] : [row.recipientAddress] })
}
