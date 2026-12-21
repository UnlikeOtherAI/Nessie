import type { CommsMessage as CommsMessageRow, PrismaClient } from '@prisma/client'
import { type CommsMessage, type CommsMessageAuthorKind } from '@nessie/schemas'
import { z } from 'zod'

import { loadCommsMessageAttachments } from './message-attachments.js'

/** Who wrote a message, from its authorship columns alone. */
const authorKind = (message: CommsMessageRow): CommsMessageAuthorKind | null => {
  if (message.kind === 'inbound') return 'customer'
  if (message.authorAgentId) return 'agent'
  if (message.authorUserId) return 'person'
  // An outbound row with no author is one the account sent outside Nessie.
  return message.kind === 'outbound' ? 'provider' : null
}

const CursorSchema = z.object({
  conversationId: z.string().uuid(),
  at: z.string().datetime(),
  id: z.string().uuid(),
}).strict()
type MessageCursor = z.infer<typeof CursorSchema>

export const parseCommsMessageCursor = (
  value: string,
  conversationId: string,
): MessageCursor | null => {
  try {
    const cursor = CursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
    return cursor.conversationId === conversationId ? cursor : null
  } catch {
    return null
  }
}

/** Caller authorizes the conversation on every page, including continuations. */
export const loadCommsMessagePage = async (
  prisma: PrismaClient,
  conversation: { id: string; organizationId: string },
  before?: MessageCursor,
  outboxTeamId?: string | null,
): Promise<{ messages: CommsMessage[]; nextCursor?: string }> => {
  const conversationId = conversation.id
  const rows = await prisma.commsMessage.findMany({
    where: {
      conversationId,
      ...(before ? { OR: [
        { occurredAt: { lt: new Date(before.at) } },
        { occurredAt: new Date(before.at), id: { lt: before.id } },
      ] } : {}),
    },
    orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    take: 201,
  })
  const page = rows.slice(0, 200)
  const oldest = page.at(-1)
  return {
    messages: await serializeCommsMessageRows(prisma, conversation.organizationId, [...page].reverse(), outboxTeamId),
    ...(rows.length > 200 && oldest ? {
      nextCursor: Buffer.from(JSON.stringify({
        conversationId, at: oldest.occurredAt.toISOString(), id: oldest.id,
      })).toString('base64url'),
    } : {}),
  }
}

/** The shared human Clients message presentation, for ticket and sender feeds. */
export const serializeCommsMessageRows = async (
  prisma: PrismaClient, organizationId: string, page: readonly CommsMessageRow[],
  outboxTeamId?: string | null,
): Promise<CommsMessage[]> => {
  const userIds = [...new Set(page.flatMap(row => row.authorUserId ? [row.authorUserId] : []))]
  const agentIds = [...new Set(page.flatMap(row => row.authorAgentId ? [row.authorAgentId] : []))]
  const outbound = page.filter(row => row.kind === 'outbound').map(row => row.id)
  const [users, agents, attachments, items] = await Promise.all([
    userIds.length ? prisma.user.findMany({
      where: { id: { in: userIds } }, select: { id: true, displayName: true },
    }) : [],
    agentIds.length ? prisma.agent.findMany({
      where: { id: { in: agentIds } }, select: { id: true, name: true },
    }) : [],
    loadCommsMessageAttachments(prisma, organizationId, page),
    outboxTeamId && outbound.length ? prisma.outboxItem.findMany({
      where: { organizationId, teamId: outboxTeamId, status: 'sent', messageId: { in: outbound } },
      select: { id: true, conversationId: true, messageId: true },
    }) : [],
  ])
  const itemByMessage = new Map(items.map(item => [item.messageId, item]))
  const labels = new Map(users.map((user) => [user.id, user.displayName]))
  const agentLabels = new Map(agents.map((agent) => [agent.id, agent.name]))
  return page.map((message) => {
    const item = itemByMessage.get(message.id)
    return {
      ...(item?.conversationId === message.conversationId ? { outboxItemId: item.id } : {}),
      id: message.id,
      streamId: message.streamId,
      kind: message.kind,
      body: message.body,
      occurredAt: message.occurredAt.toISOString(),
      authorLabel: message.authorAgentId
        ? agentLabels.get(message.authorAgentId) ?? message.authorLabel
        : message.authorUserId
          ? labels.get(message.authorUserId) ?? message.authorLabel : message.authorLabel,
      authorUserId: message.authorUserId,
      deliveryState: message.deliveryState,
      deliveredAt: message.deliveredAt?.toISOString() ?? null,
      readAt: message.readAt?.toISOString() ?? null,
      replyDisposition: message.kind !== 'inbound' ? null
        : message.importedAt ? 'imported'
          : message.noReplyNeededAt ? 'no_reply_needed'
            : message.repliedAt ? 'replied' : 'needs_reply',
      authorKind: authorKind(message),
      attachments: attachments.get(message.id) ?? [],
      deletedByCustomer: message.providerDeletedAt !== null,
      deliveryErrorCode: message.deliveryErrorCode,
      translationSource: message.translationSourceBody
        && message.translationSourceLanguage && message.translationTargetLanguage ? {
          body: message.translationSourceBody,
          sourceLanguage: message.translationSourceLanguage,
          targetLanguage: message.translationTargetLanguage,
        } : null,
    }
  })
}
