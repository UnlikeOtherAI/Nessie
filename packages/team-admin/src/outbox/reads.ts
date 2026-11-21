import { z } from 'zod'
import { queueCursorBinding } from '../queue-cursor.js'
import { Prisma } from '@prisma/client'
import {
  OUTBOX_LIMITS,
  DEFAULT_SALES_STAGES, SalesStageListSchema, COMMS_OPEN_STATES,
  outboxViewOfStatus,
  OutboxItemStatusSchema,
  type OutboxListQuery,
  type OutboxSummary,
  type OutboxView,
  type OutboxViewCounts,
} from '@nessie/schemas'

import { OutboxError, type OutboxDb, type OutboxScope, type OutboxTeamScope } from './errors.js'
import { outboxStageScope, outboxVisibleInclude, outboxListWhere, outboxReadableWhere, type OutboxItemRow } from './rows.js'

/**
 * What a reader sees of the Outbox (docs/standards/clients-outbox.md): the
 * size of each list, the requests with messages waiting, one list's items in
 * the order a person works them, and one request for its card. Every read is
 * inside the selected team, where every member reads every item.
 */

const currentOutboxWhere: Prisma.OutboxItemWhereInput = { OR: [
  { answeredByMessageId: null }, { endpoint: { team: { salesLifecycleReadyAt: null } } },
] }

const emptyCounts = (): OutboxViewCounts => ({ scheduled: 0, sent: 0, skipped: 0, to_review: 0, with_agent: 0 })

const countsOf = (groups: ReadonlyArray<{ status: string; _count: { _all: number } }>): OutboxViewCounts => {
  const counts = emptyCounts()
  for (const group of groups) {
    const status = OutboxItemStatusSchema.safeParse(group.status)
    if (status.success) counts[outboxViewOfStatus(status.data)] += group._count._all
  }
  return counts
}

/** SQL counterpart to visibleSalesRelationship for batched human sidebar counts. */
const visibleStageSql = (scope: OutboxTeamScope) => Prisma.sql`
  EXISTS (SELECT 1 FROM teams t JOIN comms_endpoints own ON own.team_id = t.id
    WHERE own.id = r.endpoint_id AND t.id = r.team_id AND own.organization_id = ${scope.organizationId}::uuid
      AND t.sales_lifecycle_ready_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM sales_relationship_evidence_endpoints d
    WHERE d.relationship_id = r.id AND NOT EXISTS (SELECT 1 FROM comms_endpoints e
      WHERE e.id = d.endpoint_id AND e.team_id = r.team_id AND e.organization_id = ${scope.organizationId}::uuid))`

const outboxLifecycleCounts = async (db: OutboxDb, scope: OutboxTeamScope) => {
  const team = await db.team.findUniqueOrThrow({ where: { id: scope.teamId },
    select: { salesStages: true, salesLifecycleReadyAt: true } })
  if (!team.salesLifecycleReadyAt) return { lifecycleReady: false }
  const [stageCounts, inboxCounts] = await Promise.all([
    db.$queryRaw<Array<{ stage: string; count: number }>>(Prisma.sql`
      SELECT r.stage, COUNT(*)::integer AS count FROM sales_relationships r
      JOIN outbox_items i ON i.sales_relationship_id = r.id
      WHERE ${visibleStageSql(scope)} AND r.team_id = ${scope.teamId}::uuid AND i.team_id = r.team_id AND i.organization_id = ${scope.organizationId}::uuid
        AND i.answered_by_message_id IS NULL AND i.status <> 'skipped' GROUP BY r.stage`),
    db.$queryRaw<Array<{ stage: string; count: number }>>(Prisma.sql`
      SELECT r.stage, COUNT(DISTINCT c.id)::integer AS count FROM sales_relationships r
      JOIN comms_streams s ON s.sales_relationship_id = r.id
      JOIN comms_conversation_streams cs ON cs.stream_id = s.id JOIN comms_conversations c ON c.id = cs.conversation_id
      WHERE ${visibleStageSql(scope)} AND r.team_id = ${scope.teamId}::uuid AND c.organization_id = ${scope.organizationId}::uuid
        AND c.state::text IN (${Prisma.join([...COMMS_OPEN_STATES])}) AND NOT c.awaiting_first_reply
        AND NOT EXISTS (SELECT 1 FROM comms_conversation_streams cs2 JOIN comms_streams s2 ON s2.id = cs2.stream_id
          JOIN comms_endpoints e2 ON e2.id = s2.endpoint_id WHERE cs2.conversation_id = c.id AND (e2.team_id IS DISTINCT FROM r.team_id OR e2.organization_id <> c.organization_id))
      GROUP BY r.stage`),
  ])
  const stages = SalesStageListSchema.parse(team.salesStages ?? DEFAULT_SALES_STAGES)
  const counted = (rows: typeof stageCounts) => stages.flatMap(stage => {
    const match = rows.find(row => row.stage === stage.key)
    return match ? [{ ...stage, count: match.count }] : []
  })
  return { lifecycleReady: true, lifecycle: counted(stageCounts), inboxLifecycle: counted(inboxCounts) }
}

export const outboxSummary = async (db: OutboxDb, scope: OutboxTeamScope): Promise<OutboxSummary> => {
  const [groups, waiting, lifecycle] = await Promise.all([
    db.outboxItem.groupBy({ by: ['status'], where: { AND: [outboxReadableWhere(scope), currentOutboxWhere] }, _count: { _all: true } }),
    db.outboxItem.groupBy({ by: ['requestId'], where: { AND: [outboxReadableWhere(scope), { status: 'to_review' }] },
      _count: { _all: true } }),
    outboxLifecycleCounts(db, scope).catch(() => ({ lifecycleReady: false })),
  ])
  const requests = waiting.length === 0 ? [] : await db.outboxRequest.findMany({
    where: { id: { in: waiting.flatMap((row) => row.requestId ? [row.requestId] : []) }, organizationId: scope.organizationId,
      teamId: scope.teamId },
    orderBy: { createdAt: 'desc' }, take: 20,
    select: { agent: { select: { name: true } }, id: true, title: true },
  })
  const count = new Map(waiting.map((row) => [row.requestId, row._count._all]))
  return {
    ...lifecycle,
    counts: countsOf(groups),
    requests: requests.map((request) => ({ agentName: request.agent.name, id: request.id, title: request.title,
      waiting: count.get(request.id) ?? 0 })),
  }
}

/**
 * The time each list is read and paged by — when it was prepared, scheduled
 * for, sent, skipped or sent back — and its direction; the id breaks ties.
 * A list with no view (one conversation's) reads as Sent does.
 */
type ViewKey = { field: 'queueEnteredAt' | 'createdAt' | 'scheduledFor' | 'sentAt' | 'skippedAt' | 'sentBackAt'; dir: 'asc' | 'desc' }
const KEY: Record<OutboxView, ViewKey> = {
  scheduled: { field: 'scheduledFor', dir: 'asc' },
  sent: { field: 'sentAt', dir: 'desc' },
  skipped: { field: 'skippedAt', dir: 'desc' },
  to_review: { field: 'createdAt', dir: 'asc' },
  with_agent: { field: 'sentBackAt', dir: 'desc' },
}
const keyOf = (view: OutboxView | undefined, lifecycle?: string): ViewKey =>
  !view && lifecycle ? { field: 'queueEnteredAt', dir: 'desc' } : KEY[view ?? 'sent']

const requiredTime = (key: ViewKey) => key.field === 'queueEnteredAt' || key.field === 'createdAt'
const tieDirection = (key: ViewKey) => key.field === 'queueEnteredAt' ? 'desc' : 'asc'

/** Nulls (a message still sending) come first in a newest-first list and last in a soonest-first one. */
const orderOf = (key: ViewKey): Prisma.OutboxItemOrderByWithRelationInput[] => [
  requiredTime(key) ? { [key.field]: key.dir }
    : { [key.field]: { sort: key.dir, nulls: key.dir === 'desc' ? 'first' : 'last' } } as
      Prisma.OutboxItemOrderByWithRelationInput,
  { id: tieDirection(key) },
]

/** Where a page resumes: the last item's own list time and id. */
export type OutboxPagePosition = { at: Date | null; id: string }

/** The position of an item in a list, for the cursor that resumes after it. */
export const outboxPagePosition = (view: OutboxView | undefined, row: OutboxItemRow, lifecycle?: string): OutboxPagePosition =>
  ({ at: row[keyOf(view, lifecycle).field] ?? null, id: row.id })

/** Everything after `after` in the list's order, so items moving between lists never shift a page. */
const afterWhere = (key: ViewKey, after: OutboxPagePosition): Prisma.OutboxItemWhereInput => {
  const later = { id: { [tieDirection(key) === 'asc' ? 'gt' : 'lt']: after.id } }
  const where = (value: unknown) => ({ [key.field]: value }) as Prisma.OutboxItemWhereInput
  if (after.at === null) {
    return key.dir === 'desc'
      ? { OR: [{ AND: [where(null), later] }, where({ not: null })] }
      : { AND: [where(null), later] }
  }
  const beyond = [where({ [key.dir === 'asc' ? 'gt' : 'lt']: after.at }), { AND: [where(after.at), later] }]
  return { OR: !requiredTime(key) && key.dir === 'asc' ? [...beyond, where(null)] : beyond }
}

/** The time a list is read by, as a window. */
const viewTimeWhere = (
  key: ViewKey, range: { gte?: Date; lte?: Date },
): Prisma.OutboxItemWhereInput => ({ [key.field]: range }) as Prisma.OutboxItemWhereInput

/**
 * How one read narrows a list beyond its query: whose items (`readable`, the
 * team's for a person by default; an agent's from `outboxAgentReadableWhere`),
 * a time window on the list's own time, and where the page starts.
 */
export type OutboxListOptions = {
  evidenceEndpointIds?: readonly string[]
  readable?: Prisma.OutboxItemWhereInput
  since?: Date
  until?: Date
  after?: OutboxPagePosition
  limit?: number
}

export const listOutboxItems = async (
  db: OutboxDb, scope: OutboxTeamScope, query: OutboxListQuery, options: OutboxListOptions = {},
): Promise<{ rows: OutboxItemRow[]; truncated: boolean }> => {
  const view = query.view ?? (query.conversationId || query.lifecycle ? undefined : 'to_review')
  const stage = await outboxStageScope(db, scope, options.evidenceEndpointIds ?? (options.readable ? [] : undefined))
  const key = keyOf(view, query.lifecycle)
  const limit = Math.min(options.limit ?? OUTBOX_LIMITS.listItems, OUTBOX_LIMITS.listItems)
  const range = { ...(options.since ? { gte: options.since } : {}), ...(options.until ? { lte: options.until } : {}) }
  const rows = await db.outboxItem.findMany({
    where: { AND: [
      outboxReadableWhere(scope),
      outboxListWhere(options.readable ?? {}, { ...query, view }),
      ...(!query.lifecycle && !query.request && !query.conversationId ? [currentOutboxWhere] : []),
      ...(query.lifecycle ? [{ salesRelationship: { ...stage, stage: query.lifecycle }, answeredByMessageId: null, status: { not: 'skipped' } }] : []),
      ...(options.since || options.until ? [viewTimeWhere(key, range)] : []),
      ...(options.after ? [afterWhere(key, options.after)] : []),
    ] },
    include: outboxVisibleInclude(stage),
    orderBy: orderOf(key),
    take: limit + 1,
  })
  return { rows: rows.slice(0, limit), truncated: rows.length > limit }
}

const pageCursor = z.object({
  binding: z.string(), at: z.string().datetime().nullable(), id: z.string().uuid(),
}).strict()

/** Current membership is resolved for every page before calling this reader. */
export const readOutboxPage = async (db: OutboxDb, scope: OutboxScope, query: OutboxListQuery) => {
  const view = query.view ?? (query.lifecycle || query.conversationId ? undefined : 'to_review')
  const binding = queueCursorBinding([scope.organizationId, scope.teamId, scope.userId], query)
  let after: OutboxPagePosition | undefined
  if (query.cursor) {
    try {
      const cursor = pageCursor.parse(JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')))
      if (cursor.binding !== binding || (!cursor.at && requiredTime(keyOf(view, query.lifecycle)))) return null
      after = { at: cursor.at ? new Date(cursor.at) : null, id: cursor.id }
    } catch { return null }
  }
  const page = await listOutboxItems(db, scope, query, { limit: 50, ...(after ? { after } : {}) })
  const last = page.rows.at(-1)
  const nextCursor = page.truncated && last ? Buffer.from(JSON.stringify({
    binding, ...outboxPagePosition(view, last, query.lifecycle),
  })).toString('base64url') : null
  return { ...page, nextCursor }
}

/**
 * One request for its card in the conversation it came from: its title and
 * agent, and how many of its items this reader can see in each list. A
 * reader who can see none of them and did not make it is answered as if it
 * did not exist.
 */
export const outboxRequestView = async (db: OutboxDb, scope: OutboxScope, requestId: string) => {
  const request = await db.outboxRequest.findFirst({
    where: { id: requestId, organizationId: scope.organizationId, teamId: scope.teamId },
    select: { agent: { select: { id: true, name: true } }, createdAt: true, id: true, requestedByUserId: true,
      title: true },
  })
  if (!request) throw new OutboxError('OUTBOX_REQUEST_NOT_FOUND', 'Request not found')
  const groups = await db.outboxItem.groupBy({ by: ['status'],
    where: { AND: [outboxReadableWhere(scope), { requestId }] }, _count: { _all: true } })
  const counts = countsOf(groups)
  const seen = Object.values(counts).reduce((sum, value) => sum + value, 0)
  if (seen === 0 && request.requestedByUserId !== scope.userId) {
    throw new OutboxError('OUTBOX_REQUEST_NOT_FOUND', 'Request not found')
  }
  return { agent: request.agent, counts, createdAt: request.createdAt.toISOString(), id: request.id,
    title: request.title }
}
