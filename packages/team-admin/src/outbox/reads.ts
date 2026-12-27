import { z } from 'zod'
import { queueCursorBinding } from '../queue-cursor.js'
import { Prisma } from '@prisma/client'
import {
  OUTBOX_BOUNCE_REASONS, OUTBOX_LIMITS, OUTBOX_UNSENT_VIEWS,
  type OutboxDeliveryFilter,
  DEFAULT_SALES_STAGES, SalesStageListSchema, COMMS_OPEN_STATES,
  outboxViewOfStatus,
  OutboxItemStatusSchema,
  type OutboxListQuery,
  type OutboxSummary,
  type OutboxView,
  type OutboxViewCounts,
} from '@nessie/schemas'

import { OutboxError, type OutboxDb, type OutboxScope, type OutboxTeamScope } from './errors.js'
import {
  outboxStageScope, outboxVisibleInclude, outboxListWhere, outboxReadableWhere, readableOutboxEndpointIds,
  type OutboxItemRow,
} from './rows.js'

/**
 * What a reader sees of the Outbox (docs/standards/clients-outbox.md): the
 * size of each list, the requests with messages waiting, one list's items in
 * the order a person works them, and one request for its card. Every read is
 * inside the selected team and limited to the channels the reader can see.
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

type OutboxReader = OutboxTeamScope & { userId?: string }

/** Outbox conversation references also survive deletion of their original conversation. */
const mineWhere = async (db: OutboxDb, scope: OutboxReader): Promise<Prisma.OutboxItemWhereInput> => {
  if (!scope.userId) return { id: { in: [] } }
  const conversations = await db.commsConversation.findMany({
    where: { organizationId: scope.organizationId, assignedUserId: scope.userId,
      streams: { some: { stream: { endpoint: { teamId: scope.teamId } } } } },
    select: { id: true },
  })
  return { OR: [
    { request: { requestedByUserId: scope.userId } },
    { conversationId: { in: conversations.map(({ id }) => id) } },
    { endpoint: { audience: 'personal', personalOwnerUserId: scope.userId } },
    { endpoint: { mailboxConnection: { ownerUserId: scope.userId } } },
  ] }
}

const outboxLifecycleCounts = async (db: OutboxDb, scope: OutboxTeamScope, endpointIds: string[],
  mineFilter: Prisma.Sql) => {
  const team = await db.team.findUniqueOrThrow({ where: { id: scope.teamId },
    select: { salesStages: true, salesLifecycleReadyAt: true } })
  if (!team.salesLifecycleReadyAt) return { lifecycleReady: false }
  // Resolve the team's evidence once for both folds in one database snapshot.
  const rows = await db.$queryRaw<Array<{ surface: 'outbox' | 'inbox'; stage: string; count: number }>>`
    WITH visible AS MATERIALIZED (
      SELECT r.* FROM sales_visible_stage_relationships(${scope.organizationId}::uuid, ${scope.teamId}::uuid,
        ${endpointIds}::uuid[]) r
      WHERE EXISTS (SELECT FROM teams t WHERE t.id=${scope.teamId}::uuid AND t.sales_lifecycle_ready_at IS NOT NULL))
      SELECT 'outbox' AS surface,r.stage, COUNT(*)::integer AS count FROM visible r
      JOIN outbox_items i ON i.sales_relationship_id = r.id
      WHERE i.team_id = ${scope.teamId}::uuid AND i.organization_id = ${scope.organizationId}::uuid
        AND i.endpoint_id = ANY(${endpointIds}::uuid[])
        ${mineFilter} AND i.answered_by_message_id IS NULL AND i.status <> 'skipped' GROUP BY r.stage
      UNION ALL
      SELECT 'inbox',r.stage, COUNT(DISTINCT c.id)::integer AS count FROM visible r
      JOIN comms_streams s ON s.sales_relationship_id = r.id
      JOIN comms_conversation_streams cs ON cs.stream_id = s.id JOIN comms_conversations c ON c.id = cs.conversation_id
      WHERE c.organization_id = ${scope.organizationId}::uuid
        AND c.state::text IN (${Prisma.join([...COMMS_OPEN_STATES])}) AND NOT c.awaiting_first_reply
        AND EXISTS (
          SELECT 1 FROM outbox_items sent
          WHERE sent.team_id = ${scope.teamId}::uuid AND sent.organization_id = ${scope.organizationId}::uuid
            AND sent.endpoint_id = ANY(${endpointIds}::uuid[]) AND sent.status = 'sent'
        )
        AND NOT EXISTS (
          SELECT 1 FROM comms_conversation_streams cs2 JOIN comms_streams s2 ON s2.id = cs2.stream_id
          WHERE cs2.conversation_id = c.id AND s2.endpoint_id <> ALL(${endpointIds}::uuid[])
        )
      GROUP BY r.stage`
  const stages = SalesStageListSchema.parse(team.salesStages ?? DEFAULT_SALES_STAGES)
  const counted = (surface: 'inbox' | 'outbox') => stages.flatMap(stage => {
    const match = rows.find(row => row.surface === surface && row.stage === stage.key)
    return match ? [{ ...stage, count: match.count }] : []
  })
  return { lifecycleReady: true, lifecycle: counted('outbox'), inboxLifecycle: counted('inbox') }
}

export const outboxSummary = async (db: OutboxDb, scope: OutboxScope, mine = false): Promise<OutboxSummary> => {
  const mineFilter = mine ? Prisma.sql`AND (
    EXISTS (SELECT FROM outbox_requests mine_request WHERE mine_request.id=i.request_id
      AND mine_request.requested_by_user_id=${scope.userId}::uuid)
    OR EXISTS (SELECT FROM comms_conversations mine_conversation WHERE mine_conversation.id=i.conversation_id
      AND mine_conversation.organization_id=i.organization_id AND mine_conversation.assigned_user_id=${scope.userId}::uuid
      AND EXISTS (SELECT FROM comms_conversation_streams cs JOIN comms_streams stream ON stream.id=cs.stream_id
        JOIN comms_endpoints endpoint ON endpoint.id=stream.endpoint_id
        WHERE cs.conversation_id=mine_conversation.id AND endpoint.team_id=i.team_id))
    OR EXISTS (SELECT FROM comms_endpoints p WHERE p.id=i.endpoint_id AND p.audience='personal'
      AND p.personal_owner_user_id=${scope.userId}::uuid)
    OR EXISTS (SELECT FROM comms_endpoints e JOIN mailbox_connections m ON m.id=e.mailbox_connection_id
      WHERE e.id=i.endpoint_id AND m.owner_user_id=${scope.userId}::uuid)
  )` : Prisma.empty
  const endpointIds = await readableOutboxEndpointIds(db, scope)
  const [groups, requests, lifecycle] = await Promise.all([
    db.$queryRaw<Array<{ status: string; count: number }>>`
      SELECT status,count(*)::integer AS count FROM outbox_items i
      WHERE team_id=${scope.teamId}::uuid AND organization_id=${scope.organizationId}::uuid
        AND endpoint_id = ANY(${endpointIds}::uuid[]) ${mineFilter}
        AND (answered_by_message_id IS NULL OR EXISTS (SELECT FROM teams
          WHERE id=${scope.teamId}::uuid AND sales_lifecycle_ready_at IS NULL))
      GROUP BY status`,
    db.$queryRaw<OutboxSummary['requests']>`
      SELECT r.id,r.title,a.name AS "agentName",w.waiting FROM outbox_requests r JOIN agents a ON a.id=r.agent_id
      JOIN LATERAL (SELECT count(*)::integer AS waiting FROM outbox_items i
        WHERE i.request_id=r.id AND i.status='to_review' AND i.team_id=r.team_id AND i.organization_id=r.organization_id
          AND i.endpoint_id = ANY(${endpointIds}::uuid[]) ${mineFilter}) w
        ON w.waiting>0
      WHERE r.team_id=${scope.teamId}::uuid AND r.organization_id=${scope.organizationId}::uuid
      ORDER BY r.created_at DESC,r.id DESC LIMIT 20`,
    outboxLifecycleCounts(db, scope, endpointIds, mineFilter).catch(() => ({ lifecycleReady: false,
      lifecycleUnavailable: true })),
  ])
  return { ...lifecycle,
    counts: countsOf(groups.map(row => ({ status: row.status, _count: { _all: row.count } }))), requests }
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
const keyOf = (view: OutboxView | undefined, acrossStatuses: boolean): ViewKey =>
  !view && acrossStatuses ? { field: 'queueEnteredAt', dir: 'desc' } : KEY[view ?? 'sent']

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

const positionOf = (row: OutboxItemRow, key: ViewKey): OutboxPagePosition =>
  ({ at: row[key.field] ?? null, id: row.id })

/** The position of an item in a list, for the cursor that resumes after it. */
export const outboxPagePosition = (view: OutboxView | undefined,
  row: OutboxItemRow, lifecycle?: string): OutboxPagePosition => positionOf(row, keyOf(view, Boolean(lifecycle)))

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
  onlyIds?: string[]
  evidenceEndpointIds?: readonly string[]
  readable?: Prisma.OutboxItemWhereInput
  since?: Date
  until?: Date
  after?: OutboxPagePosition
  limit?: number
}

const deliveryWhere = (outcome: OutboxDeliveryFilter): Prisma.OutboxItemWhereInput => {
  const email = { channel: 'email', status: 'sent' } as const
  const reported = { channel: { in: ['email', 'apple_business'] }, status: 'sent' }
  switch (outcome) {
    case 'bounced': return { ...reported, deliveryReport: { in: [...OUTBOX_BOUNCE_REASONS] } }
    case 'sent': return { ...reported, deliveryReport: null }
    case 'loaded': return { ...email, firstOpenedAt: { not: null } }
    case 'pending': return { ...email, firstOpenedAt: null, pixelToken: { not: null } }
    case 'off': return { ...email, pixelToken: null }
    default: return { ...reported, deliveryReport: outcome }
  }
}

// An outbound-only stream can exist before the address first appears in
// the contact directory. Match that stream's primary address within the team.
const contactSentItemIds = (db: OutboxDb, scope: OutboxTeamScope, contactId: string, endpointIds: string[]) =>
  db.$queryRaw<{ id: string }[]>`
    SELECT item.id FROM outbox_items item
    JOIN comms_messages msg ON msg.id = item.message_id AND msg.kind = 'outbound'
    JOIN comms_streams stream ON stream.id = msg.stream_id
      AND stream.endpoint_id = COALESCE(item.email_sender_endpoint_id, item.endpoint_id)
    JOIN comms_contact_identities identity ON identity.provider = 'email' AND identity.provider_scope = ''
      AND identity.sender_key = lower(stream.customer_address)
    WHERE item.organization_id = ${scope.organizationId}::uuid AND item.team_id = ${scope.teamId}::uuid
      AND identity.organization_id = item.organization_id AND identity.team_id = item.team_id
      AND identity.contact_id = ${contactId}::uuid
      AND stream.endpoint_id = ANY(${endpointIds}::uuid[])
      AND item.channel = 'email' AND item.status = 'sent'
      AND item.delivery_report IN (${Prisma.join([...OUTBOX_BOUNCE_REASONS])})`

export const listOutboxItems = async (
  db: OutboxDb, scope: OutboxReader, query: OutboxListQuery, options: OutboxListOptions = {},
): Promise<{ rows: OutboxItemRow[]; truncated: boolean }> => {
  const view = outboxQueryView(query)
  const contactEndpoints = query.contactId ? await readableOutboxEndpointIds(db, scope) : undefined
  const contactItems = query.contactId && contactEndpoints
    ? await contactSentItemIds(db, scope, query.contactId, contactEndpoints) : undefined
  if (contactItems?.length === 0) return { rows: [], truncated: false }
  const evidence = options.evidenceEndpointIds ?? (options.readable ? [] : contactEndpoints)
  const stage = await outboxStageScope(db, scope, evidence)
  const key = keyOf(view, Boolean(query.lifecycle || query.unsent))
  const limit = Math.min(options.limit ?? OUTBOX_LIMITS.listItems, OUTBOX_LIMITS.listItems)
  const range = { ...(options.since ? { gte: options.since } : {}), ...(options.until ? { lte: options.until } : {}) }
  const currentQueue = !query.delivery && !query.contactId && !query.lifecycle
    && !query.request && !query.conversationId
  const rows = await db.outboxItem.findMany({
    where: { AND: [
      outboxReadableWhere(scope),
      ...(options.onlyIds ? [{ id: { in: options.onlyIds } }] : []),
      ...(contactItems ? [{ id: { in: contactItems.map(item => item.id) } }] : []),
      outboxListWhere(options.readable ?? {}, { ...query, view }),
      ...(query.delivery ? [deliveryWhere(query.delivery)] : []),
      ...(query.unsent ? [{ status: { in: [...OUTBOX_UNSENT_VIEWS] } }] : []),
      ...(currentQueue ? [currentOutboxWhere] : []),
      ...(query.lifecycle ? [{ salesRelationship: { ...stage, stage: query.lifecycle }, answeredByMessageId: null, status: { not: 'skipped' } }] : []),
      ...(options.since || options.until ? [viewTimeWhere(key, range)] : []),
      ...(query.mine ? [await mineWhere(db, scope)] : []),
      ...(options.after ? [afterWhere(key, options.after)] : []),
    ] },
    include: outboxVisibleInclude(stage),
    orderBy: orderOf(key),
    take: limit + 1,
  })
  return { rows: rows.slice(0, limit), truncated: rows.length > limit }
}

const outboxQueryView = (query: OutboxListQuery) =>
  query.delivery || query.contactId ? 'sent'
    : query.view ?? (query.conversationId || query.lifecycle || query.unsent ? undefined : 'to_review')

const pageCursor = z.object({
  binding: z.string(), at: z.string().datetime().nullable(), id: z.string().uuid(),
}).strict()

/** Current membership is resolved for every page before calling this reader. */
export const readOutboxPage = async (db: OutboxDb, scope: OutboxScope, query: OutboxListQuery) => {
  const view = outboxQueryView(query)
  const key = keyOf(view, Boolean(query.lifecycle || query.unsent))
  const binding = queueCursorBinding([scope.organizationId, scope.teamId, scope.userId], query)
  let after: OutboxPagePosition | undefined
  if (query.cursor) {
    try {
      const cursor = pageCursor.parse(JSON.parse(Buffer.from(query.cursor, 'base64url').toString('utf8')))
      if (cursor.binding !== binding || (!cursor.at && requiredTime(key))) return null
      after = { at: cursor.at ? new Date(cursor.at) : null, id: cursor.id }
    } catch { return null }
  }
  const page = await listOutboxItems(db, scope, query, { limit: 50, ...(after ? { after } : {}) })
  const last = page.rows.at(-1)
  const nextCursor = page.truncated && last ? Buffer.from(JSON.stringify({
    binding, ...positionOf(last, key),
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
