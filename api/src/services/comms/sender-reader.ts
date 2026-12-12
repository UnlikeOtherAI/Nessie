import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { commsAutomationOff, CommsSenderDetailSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { commsReplyLimit, commsReplyWindow } from '@nessie/team-admin'
import { loadCommsSenderScope } from './sender-scope.js'
import { loadCommsConversationAccess } from './access.js'
import { serializeCommsMessageRows } from './message-page.js'
import { readCommsSenderActivity } from './sender-activity.js'
import { commsConversationSummary } from './conversation-summary.js'

const CursorSchema = z.object({ identityId: z.string().uuid(), endpointId: z.string().uuid().optional(),
  at: z.string().datetime(), id: z.string().uuid() }).strict()
export const CommsSenderQuerySchema = z.object({
  identityId: z.string().uuid(), endpointId: z.string().uuid().optional(), before: z.string().max(500).optional(),
}).strict()

export class CommsSenderReadError extends Error {}
export const readCommsSender = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
  input: z.infer<typeof CommsSenderQuerySchema> & { anchorId: string },
  options: { markRead?: boolean } = {},
) => {
  const scope = await loadCommsSenderScope(prisma, actor, input.anchorId, input.identityId, input.endpointId, 'history')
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
  const [rows, emailCount, activity] = await Promise.all([
    prisma.commsMessage.findMany({ where: { ...where, ...(cursor ? { OR: [
      { occurredAt: { lt: new Date(cursor.at) } }, { occurredAt: new Date(cursor.at), id: { lt: cursor.id } },
    ] } : {}) }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], take: 201 }),
    prisma.commsMessage.count({ where: { ...where, kind: 'inbound', providerDeletedAt: null } }),
    readCommsSenderActivity(prisma, actor, scope.where),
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
  const serialized = await serializeCommsMessageRows(prisma, actor.tenant.organizationId, page, actor.tenant.teamId)
  // Only conversations actually represented on this page are opened. A later intake is never marked.
  if (options.markRead !== false && page.length) await prisma.$executeRaw(Prisma.sql`
    INSERT INTO user_read_states (scope_kind, scope_id, actor_id, last_read_at, updated_at)
    SELECT 'comms_conversation', conversation_id, ${actor.actor.actorId}::uuid, max(created_at), CURRENT_TIMESTAMP FROM comms_messages
    WHERE id = ANY(${page.map((row) => row.id)}::uuid[]) GROUP BY conversation_id
    ON CONFLICT (scope_kind, scope_id, actor_id) DO UPDATE
    SET last_read_at = greatest(COALESCE(user_read_states.last_read_at, excluded.last_read_at), excluded.last_read_at),
      updated_at = CURRENT_TIMESTAMP
  `)
  const oldest = page[0]
  return CommsSenderDetailSchema.parse({ identityId: input.identityId, emailCount, sources,
    messages: serialized.map((message, index) => ({ ...message, conversationId: page[index]!.conversationId })),
    ...activity,
    ...(rows.length > 200 && oldest ? { nextCursor: Buffer.from(JSON.stringify({ identityId: input.identityId,
      ...(input.endpointId ? { endpointId: input.endpointId } : {}), at: oldest.occurredAt.toISOString(), id: oldest.id,
    })).toString('base64url') } : {}),
  })
}
