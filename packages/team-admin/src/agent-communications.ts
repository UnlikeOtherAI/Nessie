import { Prisma, type PrismaClient } from '@prisma/client'
import { z } from 'zod'
import { openOpaqueCursor, sealOpaqueCursor } from '@nessie/runtime'
import {
  AgentCommunicationSummarySchema, type AgentCommunicationPage,
  type AgentCommunicationSummary, type AuthorizedActionContext, type PaginationMeta,
} from '@nessie/schemas'
import { canReadCommunicationAgent, type AgentCommunicationReadObserver } from './agent-communication-access.js'
import { getAgentCommunication } from './agent-communication-detail.js'

export { getAgentCommunication } from './agent-communication-detail.js'
export { canReadCommunicationAgent } from './agent-communication-access.js'
export type { AgentCommunicationReadObserver, AgentCommunicationReadSource } from './agent-communication-access.js'

export class AgentCommunicationCursorError extends Error {}
const cursorSchema = z.object({
  agentId: z.string(), userId: z.string(), organizationId: z.string(), teamId: z.string(), search: z.string(),
  snapshot: z.string().datetime(), timestamp: z.string().datetime(), id: z.string(), expiresAt: z.number(),
})
const codec = (secret: string) => ({
  prefix: 'ac1.', keyPurpose: 'nessie.agent-communication-cursor.v1\0', secret,
})

/** The two persisted exchange sources share one deterministic, opaque keyset. */
export const listAgentCommunications = async (
  prisma: PrismaClient,
  actor: AuthorizedActionContext,
  agentId: string,
  input: { cursorSecret: string; cursor?: string; limit?: number; q?: string; onRead?: AgentCommunicationReadObserver },
): Promise<{ data: AgentCommunicationPage; meta: PaginationMeta } | null> => {
  if (!await canReadCommunicationAgent(prisma, actor, agentId)) return null
  const search = input.q?.trim() ?? ''
  const scope = {
    agentId, userId: actor.actor.actorId, organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId!, search,
  }
  let cursor: z.infer<typeof cursorSchema> | undefined
  if (input.cursor) {
    try {
      cursor = cursorSchema.parse(openOpaqueCursor(codec(input.cursorSecret), input.cursor))
      if (cursor.expiresAt < Date.now()
        || Object.entries(scope).some(([key, value]) => cursor![key as keyof typeof scope] !== value)) {
        throw new AgentCommunicationCursorError()
      }
    } catch { throw new AgentCommunicationCursorError('Invalid communication cursor') }
  }
  const snapshot = cursor?.snapshot ?? new Date().toISOString()
  const boundary = cursor
    ? Prisma.sql`AND (activity, id) < (${new Date(cursor.timestamp)}, ${cursor.id})`
    : Prisma.empty
  // Literal substring search is an explicit viewer filter, never intent classification.
  const searchTerm = `%${search.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')}%`
  const delegationSearch = search
    ? Prisma.sql`AND (d.brief ILIKE ${searchTerm} OR d.result_text ILIKE ${searchTerm}
        OR EXISTS (SELECT 1 FROM runs r JOIN threads t ON t.id = r.thread_id
          WHERE r.id = d.parent_run_id AND t.title ILIKE ${searchTerm}))`
    : Prisma.empty
  const mailboxSearch = search
    ? Prisma.sql`AND (m.subject ILIKE ${searchTerm} OR m.body ILIKE ${searchTerm}
        OR EXISTS (SELECT 1 FROM threads t WHERE t.id = m.thread_id AND t.title ILIKE ${searchTerm}))`
    : Prisma.empty
  const rows = await prisma.$queryRaw<Array<{ id: string; activity: Date }>>(Prisma.sql`
    WITH exchanges AS (
      SELECT 'delegation:' || d.id::text AS id, d.updated_at AS activity
      FROM agent_delegations d
      WHERE d.organization_id = ${scope.organizationId}::uuid
        AND (d.coordinator_agent_id = ${agentId}::uuid OR d.target_agent_id = ${agentId}::uuid)
        ${delegationSearch}
      UNION ALL
      SELECT 'mailbox:' || m.id::text AS id,
        GREATEST(m.updated_at, COALESCE((
          SELECT MAX(reply.created_at) FROM messages reply
          WHERE reply.thread_id = m.thread_id AND reply.deleted_at IS NULL AND (
            reply.client_message_id IN (
              SELECT 'run-reply:' || r.id::text FROM runs r
              JOIN messages trigger ON trigger.id = r.trigger_message_id
              WHERE r.thread_id = m.thread_id AND r.agent_id = m.to_agent_id
                AND (trigger.client_message_id = 'mailbox:' || m.id::text
                  OR EXISTS (SELECT 1 FROM messages source
                    WHERE source.thread_id = m.thread_id AND source.client_message_id = 'mailbox:' || m.id::text
                      AND source.metadata ->> 'mailboxReplyRunId' = r.id::text))
            ) OR reply.id::text IN (
              SELECT completed.payload #>> '{delivery,messageId}' FROM queue_jobs dispatched
              JOIN queue_jobs completed ON completed.idempotency_key =
                'run-completion-followup:' || (dispatched.payload ->> 'runId')
              WHERE dispatched.idempotency_key = 'mailbox:' || m.id::text
                AND completed.payload #>> '{delivery,kind}' = 'message'
            )
          )
        ), m.updated_at)) AS activity
      FROM agent_mailbox_messages m
      WHERE m.organization_id = ${scope.organizationId}::uuid
        AND (m.from_agent_id = ${agentId}::uuid OR m.to_agent_id = ${agentId}::uuid)
        AND m.from_agent_id IS NOT NULL AND m.to_agent_id IS NOT NULL AND m.thread_id IS NOT NULL
        ${mailboxSearch}
    )
    SELECT id, activity FROM exchanges
    WHERE activity <= ${new Date(snapshot)} ${boundary}
    ORDER BY activity DESC, id DESC LIMIT 101
  `)
  const limit = Math.max(1, Math.min(input.limit ?? 25, 50))
  const items: AgentCommunicationSummary[] = []
  let scanned = 0
  for (const row of rows.slice(0, 100)) {
    scanned++
    const detail = await getAgentCommunication(prisma, actor, agentId, row.id, { onRead: input.onRead })
    if (!detail) continue
    items.push(AgentCommunicationSummarySchema.parse(detail))
    if (items.length === limit) break
  }
  const anchor = rows[scanned - 1]
  const hasMore = scanned < rows.length
  const nextCursor = hasMore && anchor ? sealOpaqueCursor(codec(input.cursorSecret), {
    ...scope, snapshot, timestamp: anchor.activity.toISOString(), id: anchor.id,
    expiresAt: cursor?.expiresAt ?? Date.now() + 10 * 60 * 1000,
  }) : null
  return { data: { items }, meta: { hasMore: nextCursor !== null, nextCursor, prevCursor: null } }
}
