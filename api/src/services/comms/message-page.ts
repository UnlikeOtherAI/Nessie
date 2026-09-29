import type { PrismaClient } from '@prisma/client'
import type { CommsMessage } from '@nessie/schemas'
import { z } from 'zod'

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
  conversationId: string,
  before?: MessageCursor,
): Promise<{ messages: CommsMessage[]; nextCursor?: string }> => {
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
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(page.flatMap((row) => row.authorUserId ? [row.authorUserId] : []))] } },
    select: { id: true, displayName: true },
  })
  const labels = new Map(users.map((user) => [user.id, user.displayName]))
  return {
    messages: page.reverse().map((message) => ({
      id: message.id,
      streamId: message.streamId,
      kind: message.kind,
      body: message.body,
      occurredAt: message.occurredAt.toISOString(),
      authorLabel: message.authorUserId
        ? labels.get(message.authorUserId) ?? message.authorLabel : message.authorLabel,
      authorUserId: message.authorUserId,
      deliveryState: message.deliveryState,
      replyDisposition: message.kind !== 'inbound' ? null
        : message.importedAt ? 'imported'
          : message.noReplyNeededAt ? 'no_reply_needed'
            : message.repliedAt ? 'replied' : 'needs_reply',
    })),
    ...(rows.length > 200 && oldest ? {
      nextCursor: Buffer.from(JSON.stringify({
        conversationId, at: oldest.occurredAt.toISOString(), id: oldest.id,
      })).toString('base64url'),
    } : {}),
  }
}
