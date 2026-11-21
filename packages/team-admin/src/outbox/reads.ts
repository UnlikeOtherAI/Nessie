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
import { outboxItemInclude, outboxListWhere, outboxReadableWhere, type OutboxItemRow } from './rows.js'

/**
 * What a reader sees of the Outbox (docs/standards/clients-outbox.md): the
 * size of each list, the requests with messages waiting, one list's items in
 * the order a person works them, and one request for its card. Every read is
 * inside the selected team, where every member reads every item.
 */

const emptyCounts = (): OutboxViewCounts => ({ scheduled: 0, sent: 0, skipped: 0, to_review: 0, with_agent: 0 })

const countsOf = (groups: ReadonlyArray<{ status: string; _count: { _all: number } }>): OutboxViewCounts => {
  const counts = emptyCounts()
  for (const group of groups) {
    const status = OutboxItemStatusSchema.safeParse(group.status)
    if (status.success) counts[outboxViewOfStatus(status.data)] += group._count._all
  }
  return counts
}

export const outboxSummary = async (db: OutboxDb, scope: OutboxTeamScope): Promise<OutboxSummary> => {
  const [groups, waiting, team, stageCounts, inboxCounts] = await Promise.all([
    db.outboxItem.groupBy({ by: ['status'], where: { ...outboxReadableWhere(scope), answeredByMessageId: null }, _count: { _all: true } }),
    db.outboxItem.groupBy({ by: ['requestId'], where: { AND: [outboxReadableWhere(scope), { status: 'to_review', requestId: { not: null } }] },
      _count: { _all: true } }),
    db.team.findUniqueOrThrow({ where: { id: scope.teamId }, select: { salesStages: true } }),
    db.$queryRaw<Array<{ stage: string; count: number }>>(Prisma.sql`
      SELECT r.stage, COUNT(*)::integer AS count FROM sales_relationships r
      JOIN outbox_items i ON i.sales_relationship_id = r.id
      WHERE r.team_id = ${scope.teamId}::uuid AND i.team_id = r.team_id AND i.organization_id = ${scope.organizationId}::uuid
        AND i.answered_by_message_id IS NULL AND i.status <> 'skipped' GROUP BY r.stage`),
    db.$queryRaw<Array<{ stage: string; count: number }>>(Prisma.sql`
      SELECT r.stage, COUNT(DISTINCT c.id)::integer AS count FROM sales_relationships r
      JOIN comms_streams s ON s.sales_relationship_id = r.id
      JOIN comms_conversation_streams cs ON cs.stream_id = s.id JOIN comms_conversations c ON c.id = cs.conversation_id
      WHERE r.team_id = ${scope.teamId}::uuid AND c.organization_id = ${scope.organizationId}::uuid
        AND c.state::text IN (${Prisma.join([...COMMS_OPEN_STATES])}) AND NOT c.awaiting_first_reply
        AND NOT EXISTS (SELECT 1 FROM comms_conversation_streams cs2 JOIN comms_streams s2 ON s2.id = cs2.stream_id
          JOIN comms_endpoints e2 ON e2.id = s2.endpoint_id WHERE cs2.conversation_id = c.id AND e2.team_id <> r.team_id)
      GROUP BY r.stage`),
  ])
  const requests = waiting.length === 0 ? [] : await db.outboxRequest.findMany({
    where: { id: { in: waiting.flatMap((row) => row.requestId ? [row.requestId] : []) }, organizationId: scope.organizationId,
      teamId: scope.teamId },
    orderBy: { createdAt: 'desc' }, take: 20,
    select: { agent: { select: { name: true } }, id: true, title: true },
  })
  const count = new Map(waiting.map((row) => [row.requestId, row._count._all]))
  const stages = SalesStageListSchema.parse(team.salesStages ?? DEFAULT_SALES_STAGES)
  const counted = (rows: typeof stageCounts) => stages.flatMap(stage => {
    const match = rows.find(row => row.stage === stage.key)
    return match ? [{ ...stage, count: match.count }] : []
  })
  return {
    lifecycle: counted(stageCounts), inboxLifecycle: counted(inboxCounts),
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
type ViewKey = { field: 'createdAt' | 'scheduledFor' | 'sentAt' | 'skippedAt' | 'sentBackAt'; dir: 'asc' | 'desc' }
const KEY: Record<OutboxView, ViewKey> = {
  scheduled: { field: 'scheduledFor', dir: 'asc' },
  sent: { field: 'sentAt', dir: 'desc' },
  skipped: { field: 'skippedAt', dir: 'desc' },
  to_review: { field: 'createdAt', dir: 'asc' },
  with_agent: { field: 'sentBackAt', dir: 'desc' },
}
const keyOf = (view: OutboxView | undefined): ViewKey => KEY[view ?? 'sent']

/** Nulls (a message still sending) come first in a newest-first list and last in a soonest-first one. */
const orderOf = (key: ViewKey): Prisma.OutboxItemOrderByWithRelationInput[] => [
  key.field === 'createdAt' ? { createdAt: key.dir }
    : { [key.field]: { sort: key.dir, nulls: key.dir === 'desc' ? 'first' : 'last' } } as
      Prisma.OutboxItemOrderByWithRelationInput,
  { id: 'asc' },
]

/** Where a page resumes: the last item's own list time and id. */
export type OutboxPagePosition = { at: Date | null; id: string }

/** The position of an item in a list, for the cursor that resumes after it. */
export const outboxPagePosition = (view: OutboxView | undefined, row: OutboxItemRow): OutboxPagePosition =>
  ({ at: row[keyOf(view).field] ?? null, id: row.id })

/** Everything after `after` in the list's order, so items moving between lists never shift a page. */
const afterWhere = (key: ViewKey, after: OutboxPagePosition): Prisma.OutboxItemWhereInput => {
  const later = { id: { gt: after.id } }
  const where = (value: unknown) => ({ [key.field]: value }) as Prisma.OutboxItemWhereInput
  if (after.at === null) {
    return key.dir === 'desc'
      ? { OR: [{ AND: [where(null), later] }, where({ not: null })] }
      : { AND: [where(null), later] }
  }
  const beyond = [where({ [key.dir === 'asc' ? 'gt' : 'lt']: after.at }), { AND: [where(after.at), later] }]
  return { OR: key.dir === 'asc' ? [...beyond, where(null)] : beyond }
}

/** The time a list is read by, as a window. */
const viewTimeWhere = (
  view: OutboxView | undefined, range: { gte?: Date; lte?: Date },
): Prisma.OutboxItemWhereInput => ({ [keyOf(view).field]: range }) as Prisma.OutboxItemWhereInput

/**
 * How one read narrows a list beyond its query: whose items (`readable`, the
 * team's for a person by default; an agent's from `outboxAgentReadableWhere`),
 * a time window on the list's own time, and where the page starts.
 */
export type OutboxListOptions = {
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
  const key = keyOf(view)
  const limit = Math.min(options.limit ?? OUTBOX_LIMITS.listItems, OUTBOX_LIMITS.listItems)
  const range = { ...(options.since ? { gte: options.since } : {}), ...(options.until ? { lte: options.until } : {}) }
  const rows = await db.outboxItem.findMany({
    where: { AND: [
      outboxListWhere(options.readable ?? outboxReadableWhere(scope), { ...query, view }),
      ...(!query.request && !query.conversationId && !options.readable ? [{ answeredByMessageId: null }] : []),
      ...(query.lifecycle ? [{ salesRelationship: { stage: query.lifecycle }, status: { not: 'skipped' } }] : []),
      ...(options.since || options.until ? [viewTimeWhere(view, range)] : []),
      ...(options.after ? [afterWhere(key, options.after)] : []),
    ] },
    include: outboxItemInclude,
    orderBy: query.lifecycle && !view ? [{ createdAt: 'desc' }, { id: 'desc' }] : orderOf(key),
    take: limit + 1,
  })
  return { rows: rows.slice(0, limit), truncated: rows.length > limit }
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
