import type { Prisma } from '@prisma/client'
import type { ExecutorIMessageIncoming } from '@nessie/schemas'

import { personalIMessageContent } from './personal-imessage-inbox.js'

/**
 * iMessage in Clients (docs/standards/imessage.md): one owner-only
 * `CommsEndpoint` per Mac, in the team iMessage was switched on in. Only its
 * owner sees it (`ownerUserId`, enforced by `commsEndpointVisibleTo` at every
 * reader). There is no enrolment, no agent grant and no responder step: the
 * owner holds the one manager grant, and is assigned every conversation.
 */
export type IMessageClientsTarget = {
  executorId: string; organizationId: string; teamId: string; ownerUserId: string
  address: string | null; commsEndpointId: string | null
}

const channelName = (address: string | null): string => address ?? 'iMessage'

/** The channel, made once and renamed when the owner chooses another address. Answers its id. */
export const ensureIMessageClientsChannelInTransaction = async (
  tx: Prisma.TransactionClient, target: IMessageClientsTarget,
): Promise<string> => {
  const existing = target.commsEndpointId ? await tx.commsEndpoint.findFirst({
    where: { id: target.commsEndpointId, provider: 'imessage', ownerUserId: target.ownerUserId },
    select: { id: true, address: true, teamId: true },
  }) : await tx.commsEndpoint.findUnique({
    where: { organizationId_provider_externalAccountId: {
      organizationId: target.organizationId, provider: 'imessage', externalAccountId: `executor:${target.executorId}`,
    } },
    select: { id: true, address: true, teamId: true, ownerUserId: true },
  }).then((row) => row && row.ownerUserId === target.ownerUserId ? row : null)
  if (existing) {
    if (target.address && existing.address !== target.address) {
      await tx.commsEndpoint.update({ where: { id: existing.id },
        data: { address: target.address, label: channelName(target.address) } })
    }
    return existing.id
  }
  const created = await tx.commsEndpoint.create({ data: {
    organizationId: target.organizationId, teamId: target.teamId, provider: 'imessage',
    externalAccountId: `executor:${target.executorId}`, label: channelName(target.address),
    address: target.address ?? '', status: 'active', syncHealthCode: 'healthy',
    ownerUserId: target.ownerUserId, monitorUserId: target.ownerUserId,
    grants: { create: { userId: target.ownerUserId, role: 'manager', grantedByUserId: target.ownerUserId } },
  }, select: { id: true } })
  return created.id
}

export type StoredClientsIMessage = { guid: string; created: boolean; conversationId: string; endpointId: string }

/**
 * Both directions of the owner's chats: what others wrote as inbound, what
 * the owner wrote (on the Mac, an iPhone, or through Nessie) as outbound, so
 * the Clients thread mirrors the Messages chat. Messages' GUID is the
 * provider id, deduplicated per stream; a reply Nessie handed the Mac already
 * carries it, so its echo adds nothing. No contact, CRM record or suggestion
 * is made, no agent wakes and nothing replies: who the owner talks to stays
 * theirs.
 */
export const storeIMessagesInClientsInTransaction = async (tx: Prisma.TransactionClient, input: {
  endpointId: string; organizationId: string; ownerUserId: string; messages: readonly ExecutorIMessageIncoming[]
}): Promise<StoredClientsIMessage[]> => {
  const stored: StoredClientsIMessage[] = []
  for (const message of input.messages) {
    const name = message.conversation.group ? message.conversation.name : null
    const stream = await tx.commsStream.upsert({
      where: { endpointId_externalStreamId: {
        endpointId: input.endpointId, externalStreamId: message.conversation.id,
      } },
      update: name ? { customerDisplayName: name } : {},
      create: {
        endpointId: input.endpointId, externalStreamId: message.conversation.id,
        customerAddress: message.conversation.id, ...(name ? { customerDisplayName: name } : {}),
        conversations: { create: { conversation: { create: {
          organizationId: input.organizationId, topic: name ?? message.conversation.id, state: 'resolved',
          assignedUserId: input.ownerUserId,
        } } } },
      },
      select: { id: true, conversations: { select: { conversationId: true }, take: 1 } },
    })
    const conversationId = stream.conversations[0]!.conversationId
    const occurredAt = new Date(message.receivedAt)
    const written = await tx.commsMessage.createMany({ data: [{
      streamId: stream.id, conversationId, kind: message.fromMe ? 'outbound' : 'inbound',
      providerMessageId: message.guid, body: personalIMessageContent(message), occurredAt,
      ...(message.fromMe ? { deliveryState: 'sent' as const, authorLabel: message.sender, deliveredAt: occurredAt } : {}),
    }], skipDuplicates: true })
    const created = written.count === 1
    if (created) {
      // The owner's own message, written anywhere, answers what came before it.
      if (message.fromMe) {
        await tx.commsMessage.updateMany({ where: { conversationId, kind: 'inbound', repliedAt: null,
          occurredAt: { lte: occurredAt } }, data: { repliedAt: occurredAt } })
      }
      const oldest = await tx.commsMessage.findFirst({ where: { conversationId, kind: 'inbound',
        repliedAt: null, noReplyNeededAt: null, importedAt: null }, orderBy: [{ occurredAt: 'asc' }, { id: 'asc' }],
      select: { occurredAt: true } })
      const newest = await tx.commsMessage.findFirst({ where: { conversationId },
        orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], select: { occurredAt: true } })
      await tx.commsConversation.update({ where: { id: conversationId }, data: {
        revision: { increment: 1 }, sendFenceRevision: { increment: 1 },
        state: oldest ? 'needs_reply' : 'resolved',
        latestMessageAt: newest?.occurredAt ?? null, oldestNeedsReplyAt: oldest?.occurredAt ?? null,
      } })
    }
    stored.push({ guid: message.guid, created, conversationId, endpointId: input.endpointId })
  }
  return stored
}
