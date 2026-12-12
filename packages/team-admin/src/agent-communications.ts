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
export { canReadCommunicationAgent, filterReadableCommunicationAgents } from './agent-communication-access.js'
export type { AgentCommunicationReadObserver, AgentCommunicationReadSource } from './agent-communication-access.js'

export class AgentCommunicationCursorError extends Error {}
/** One page plus the row that says another exists. */
const PAGE_WINDOW = 101
const DETAIL_CONCURRENCY = 8
// A message id as `text` emits it: lowercase, so a cast matches exactly what a
// text comparison against `messages.id::text` would, while keeping the pk probe.
const UUID_PATTERN = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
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
  const snapshotAt = new Date(snapshot)
  const boundaryAt = cursor ? new Date(cursor.timestamp) : null
  // The keyset boundary, written so a delegation arm can range-scan its index
  // on `updated_at` before the id tie-break applies.
  const delegationBoundary = (key: Prisma.Sql) => boundaryAt
    ? Prisma.sql`AND d.updated_at <= ${boundaryAt}
        AND (d.updated_at < ${boundaryAt} OR ${key} < ${cursor!.id})`
    : Prisma.empty
  const boundary = boundaryAt
    ? Prisma.sql`AND (activity, id) < (${boundaryAt}, ${cursor!.id})`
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
  // A delegation's activity is its own `updated_at`, so each side is read in
  // index order and stops at the page window. UNION, not UNION ALL: an agent
  // that delegated to itself is one exchange, not two.
  const delegationArm = (side: 'coordinator_agent_id' | 'target_agent_id') => {
    const key = Prisma.sql`('delegation:' || d.id::text)`
    return Prisma.sql`(
      SELECT ${key} AS id, d.updated_at AS activity
      FROM agent_delegations d
      WHERE d.organization_id = ${scope.organizationId}::uuid
        AND d.${Prisma.raw(side)} = ${agentId}::uuid
        AND d.updated_at <= ${snapshotAt}
        ${delegationBoundary(key)}
        ${delegationSearch}
      ORDER BY d.updated_at DESC, ${key} DESC
      LIMIT ${PAGE_WINDOW}
    )`
  }
  // A mailbox exchange is active until its last linked reply: the run that
  // answered it (`run-reply:<run>`), or the completion follow-up its dispatched
  // run delivered as a message. Each link is a unique-key or indexed probe per
  // exchange — the same links `loadMailboxReplies` follows for the detail. The
  // answering run is found from the exchange's own `mailbox:<id>` message in
  // its thread: the run it triggered (`runs_trigger_message_idx`) or the batch
  // run it names, never by walking every run in that thread.
  const rows = await prisma.$queryRaw<Array<{ id: string; activity: Date }>>(Prisma.sql`
    WITH exchanges AS (
      ${delegationArm('coordinator_agent_id')}
      UNION
      ${delegationArm('target_agent_id')}
      UNION ALL
      SELECT 'mailbox:' || m.id::text AS id,
        GREATEST(m.updated_at, run_reply.at, followup.at) AS activity
      FROM agent_mailbox_messages m
      LEFT JOIN LATERAL (
        SELECT MAX(reply.created_at) AS at
        FROM messages source
        JOIN runs r ON r.agent_id = m.to_agent_id AND r.thread_id = m.thread_id
          AND (r.trigger_message_id = source.id OR r.id = CASE
            WHEN source.metadata ->> 'mailboxReplyRunId' ~ ${UUID_PATTERN}
            THEN (source.metadata ->> 'mailboxReplyRunId')::uuid END)
        JOIN messages reply ON reply.thread_id = m.thread_id
          AND reply.client_message_id = 'run-reply:' || r.id::text
          AND reply.deleted_at IS NULL
        WHERE source.thread_id = m.thread_id AND source.client_message_id = 'mailbox:' || m.id::text
      ) run_reply ON true
      LEFT JOIN LATERAL (
        SELECT MAX(reply.created_at) AS at
        FROM queue_jobs dispatched
        JOIN queue_jobs completed ON completed.idempotency_key =
          'run-completion-followup:' || (dispatched.payload ->> 'runId')
        JOIN messages reply ON reply.id = CASE
            WHEN completed.payload #>> '{delivery,messageId}' ~ ${UUID_PATTERN}
            THEN (completed.payload #>> '{delivery,messageId}')::uuid END
          AND reply.thread_id = m.thread_id AND reply.deleted_at IS NULL
        WHERE dispatched.idempotency_key = 'mailbox:' || m.id::text
          AND completed.payload #>> '{delivery,kind}' = 'message'
      ) followup ON true
      WHERE m.organization_id = ${scope.organizationId}::uuid
        AND (m.from_agent_id = ${agentId}::uuid OR m.to_agent_id = ${agentId}::uuid)
        AND m.from_agent_id IS NOT NULL AND m.to_agent_id IS NOT NULL AND m.thread_id IS NOT NULL
        ${mailboxSearch}
    )
    SELECT id, activity FROM exchanges
    WHERE activity <= ${snapshotAt} ${boundary}
    ORDER BY activity DESC, id DESC LIMIT ${PAGE_WINDOW}
  `)
  const limit = Math.max(1, Math.min(input.limit ?? 25, 50))
  const items: AgentCommunicationSummary[] = []
  const candidates = rows.slice(0, PAGE_WINDOW - 1)
  let scanned = 0
  // Detail reads run concurrently, a batch no larger than the items still
  // needed: every readable row of a batch is then returned, so nothing is read
  // (and observed) beyond what the page shows.
  while (scanned < candidates.length && items.length < limit) {
    const batch = candidates.slice(scanned, scanned + Math.min(limit - items.length, DETAIL_CONCURRENCY))
    const details = await Promise.all(batch.map((row) =>
      getAgentCommunication(prisma, actor, agentId, row.id, { onRead: input.onRead })))
    for (const detail of details) {
      scanned++
      if (detail) items.push(AgentCommunicationSummarySchema.parse(detail))
    }
  }
  const anchor = rows[scanned - 1]
  const hasMore = scanned < rows.length
  const nextCursor = hasMore && anchor ? sealOpaqueCursor(codec(input.cursorSecret), {
    ...scope, snapshot, timestamp: anchor.activity.toISOString(), id: anchor.id,
    expiresAt: cursor?.expiresAt ?? Date.now() + 10 * 60 * 1000,
  }) : null
  return { data: { items }, meta: { hasMore: nextCursor !== null, nextCursor, prevCursor: null } }
}
