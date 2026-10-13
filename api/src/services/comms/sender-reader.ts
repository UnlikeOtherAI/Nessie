import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { commsAutomationOff, CommsSenderDetailSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { commsReplyLimit, commsReplyWindow, findChannelResponder } from '@nessie/team-admin'
import { loadCommsSenderScope } from './sender-scope.js'
import { loadCommsConversationAccess } from './access.js'
import { serializeCommsMessageRows } from './message-page.js'
import { commsConversationSummary } from './conversation-summary.js'

const CursorSchema = z.object({ identityId: z.string().uuid(), endpointId: z.string().uuid().optional(),
  at: z.string().datetime(), id: z.string().uuid() }).strict()
export class CommsSenderReadError extends Error {}
export const readCommsSender = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { anchorId: string; identityId: string; endpointId?: string | undefined; before?: string | undefined },
) => {
  const scope = await loadCommsSenderScope(prisma, actor, input.anchorId, input.identityId, input.endpointId)
  if (!scope) return null
  let cursor: z.infer<typeof CursorSchema> | undefined
  if (input.before) {
    const parsed = CursorSchema.safeParse(JSON.parse(Buffer.from(input.before, 'base64url').toString('utf8')))
    if (!parsed.success || parsed.data.identityId !== input.identityId || parsed.data.endpointId !== input.endpointId) {
      throw new CommsSenderReadError('Invalid sender cursor')
    }
    cursor = parsed.data
  }
  const where = { conversation: scope.where }
  const [rows, emailCount, responder] = await Promise.all([
    prisma.commsMessage.findMany({ where: { ...where, ...(cursor ? { OR: [
      { occurredAt: { lt: new Date(cursor.at) } }, { occurredAt: new Date(cursor.at), id: { lt: cursor.id } },
    ] } : {}) }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 201 }),
    prisma.commsMessage.count({ where: { ...where, kind: 'inbound', providerDeletedAt: null } }),
    findChannelResponder(prisma, scope.anchor.conversation.streams[0]!.stream.endpointId),
  ])
  const page = rows.slice(0, 200).reverse()
  const ids = [...new Set([input.anchorId, ...page.map((row) => row.conversationId)])]
  const accesses = await Promise.all(ids.map((id) => loadCommsConversationAccess(prisma, actor, id)))
  // A grant/identity change between the page and source read refuses the whole read.
  if (accesses.some((access) => !access || access.conversation.streams.some(({ stream }) =>
    stream.identityId !== input.identityId))) return null
  const sources = accesses.flatMap((access) => access ? [{
    ...commsConversationSummary(access.conversation, null, { message: null, delivery: null }, null,
      commsAutomationOff(), { unreadCount: 0, lifecycle: null }),
    sendFenceRevision: access.conversation.sendFenceRevision, permissions: access.permissions, contact: null,
    streams: access.conversation.streams.map(({ stream }) => ({ id: stream.id, endpointId: stream.endpointId,
      subject: stream.subject, customerAddress: stream.customerAddress, identityId: stream.identityId,
      provider: stream.endpoint.provider, customerDisplayName: stream.customerDisplayName,
      replyWindow: commsReplyWindow({ provider: stream.endpoint.provider, lastInboundAt: null,
        author: 'person', humanAgentTag: false, now: new Date() }), replyLimit: commsReplyLimit(stream.endpoint.provider),
    })),
  }] : [])
  const serialized = await serializeCommsMessageRows(prisma, actor.tenant.organizationId, page)
  // Only conversations actually represented on this page are opened. A later intake is never marked.
  if (page.length) await prisma.$executeRaw(Prisma.sql`
    INSERT INTO comms_conversation_reads (conversation_id, user_id, last_read_at)
    SELECT conversation_id, ${actor.actor.actorId}::uuid, max(created_at) FROM comms_messages
    WHERE id = ANY(${page.map((row) => row.id)}::uuid[]) GROUP BY conversation_id
    ON CONFLICT (conversation_id, user_id) DO UPDATE
    SET last_read_at = greatest(comms_conversation_reads.last_read_at, excluded.last_read_at)
  `)
  const agent = responder ? await prisma.agent.findUnique({ where: { id: responder.agentId }, select: { id: true, name: true } }) : null
  const anchor = scope.anchor.conversation
  const oldest = page[0]
  return CommsSenderDetailSchema.parse({ identityId: input.identityId, emailCount, sources,
    messages: serialized.map((message, index) => ({ ...message, conversationId: page[index]!.conversationId })),
    agent, activity: anchor.agentThreadId && anchor.streams[0]?.stream.endpoint.roomChannelId
      ? { threadId: anchor.agentThreadId, channelId: anchor.streams[0].stream.endpoint.roomChannelId } : null,
    ...(rows.length > 200 && oldest ? { nextCursor: Buffer.from(JSON.stringify({ identityId: input.identityId,
      ...(input.endpointId ? { endpointId: input.endpointId } : {}), at: oldest.occurredAt.toISOString(), id: oldest.id,
    })).toString('base64url') } : {}),
  })
}
