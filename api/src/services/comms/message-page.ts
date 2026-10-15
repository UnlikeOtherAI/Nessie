import type { CommsMessage as CommsMessageRow, PrismaClient } from '@prisma/client'
import { type AuthorizedActionContext, type CommsMessage, type CommsMessageAuthorKind } from '@nessie/schemas'
import { HistoricalPeopleReadError, type HistoricalPeopleDeps } from '@nessie/team-admin'
import { z } from 'zod'

import { loadCommsMessageAttachments } from './message-attachments.js'
import { organizationPersonNames } from '../organization-person-names.js'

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
  actor: AuthorizedActionContext,
  before?: MessageCursor,
  deps: HistoricalPeopleDeps = {},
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
    messages: await serializeCommsMessageRows(prisma, conversation.organizationId, [...page].reverse(), actor, deps),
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
  actor: AuthorizedActionContext, deps: HistoricalPeopleDeps = {},
): Promise<CommsMessage[]> => {
  if (actor.actor.actorType !== 'user' || actor.tenant.organizationId !== organizationId) {
    throw new HistoricalPeopleReadError(403)
  }
  // The callers admitted every source conversation; verify original durable
  // org provenance before projecting a page, including cross-conversation sender feeds.
  const conversationIds = [...new Set(page.map(row => row.conversationId))]
  const conversations = conversationIds.length === 0 ? [] : await prisma.commsConversation.findMany({
    where: { id: { in: conversationIds } }, select: { id: true, organizationId: true },
  })
  if (conversations.length !== conversationIds.length
    || conversations.some(row => row.organizationId !== organizationId)) throw new HistoricalPeopleReadError(403)
  const labels = await organizationPersonNames(prisma, { organizationId, viewerUserId: actor.actor.actorId,
    uoaIdentity: actor.actionContext.uoaIdentity }, deps)(page.flatMap(row =>
    authorKind(row) === 'person' && row.authorUserId ? [row.authorUserId] : []))
  const agentIds = [...new Set(page.flatMap((row) => row.authorAgentId ? [row.authorAgentId] : []))]
  const agents = agentIds.length === 0 ? [] : await prisma.agent.findMany({
    where: { id: { in: agentIds } },
    select: { id: true, name: true },
  })
  const attachments = await loadCommsMessageAttachments(prisma, organizationId, page)
  const agentLabels = new Map(agents.map((agent) => [agent.id, agent.name]))
  return page.map((message) => ({
      id: message.id,
      streamId: message.streamId,
      kind: message.kind,
      body: message.body,
      occurredAt: message.occurredAt.toISOString(),
      authorLabel: authorKind(message) === 'person'
        ? labels.get(message.authorUserId!) ?? null
        : authorKind(message) === 'agent'
        ? agentLabels.get(message.authorAgentId!) ?? message.authorLabel
        : message.authorLabel,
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
    }))
}
