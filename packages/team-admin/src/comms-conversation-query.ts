import type { Prisma, PrismaClient } from '@prisma/client'
import {
  COMMS_OPEN_STATES,
  CommsConversationSortSchema,
  type CommsConversationCounts,
  type CommsConversationSort,
  type CommsConversationStateFilter,
  type CommsConversationView,
} from '@nessie/schemas'
import { z } from 'zod'
export { queueCursorBinding } from './queue-cursor.js'

/** A relationship can depend on messages from several endpoints, even when its item is team-readable. */
export const visibleSalesRelationship = (teamIds: string[],
  endpointIds: readonly string[]): Prisma.SalesRelationshipWhereInput => ({
  teamId: { in: teamIds },
  team: { salesLifecycleReadyAt: { not: null } },
  stageConfirmed: true,
  endpointId: { in: [...endpointIds] },
  sources: { some: {}, every: { endpointId: { in: [...endpointIds] } } },
  evidenceEndpoints: { none: { endpointId: { notIn: [...endpointIds] } } },
})

/**
 * The one definition of "which conversations" in Clients
 * (docs/plans/2026-09-28-comms/dashboard.md §5). The Inbox list, every count
 * the menu and the Dashboard show, the Dashboard's rows, the paired-agent MCP
 * list and an agent's `clients_list` all read through `commsConversationWhere`,
 * so a number can never disagree with the queue it opens. A person's scope is
 * resolved from entitlement in the API (`resolveCommsConversationScope`); an
 * agent's is the channels it was added to.
 */

/** What the caller may see: a person's from entitlement, once per request; an agent's from its channel rows. */
export type CommsConversationScope = {
  organizationId: string
  actorUserId: string
  /** Every team the caller may read in Clients, whatever the session's team. */
  teamIds: string[]
  /** Every Clients account those teams own. */
  endpoints: Array<{ id: string; teamId: string }>
}

export type CommsConversationCriteria = {
  lifecycle?: string | undefined
  view?: CommsConversationView | undefined
  state?: CommsConversationStateFilter | undefined
  onlyUnreplied?: 'true' | 'false' | undefined
  endpointId?: string | undefined
  teamId?: string | undefined
  assignee?: string | undefined
  search?: string | undefined
  /** Only conversations whose streams reached this contact (contact-identities/api.md §2). */
  contact?: string | undefined
  /**
   * Only conversations whose streams reached one of these contacts: a
   * lifecycle stage's, resolved live from the CRM (`conversation-stages.ts`).
   */
  contactIds?: readonly string[] | undefined
  /** Only conversations whose latest message is at or after this time. */
  since?: Date | undefined
  /** Only conversations whose latest message is at or before this time. */
  until?: Date | undefined
}

/** The teams that own at least one Clients account the caller can see. */
export const commsScopeTeamIds = (scope: CommsConversationScope): string[] =>
  [...new Set(scope.endpoints.map((endpoint) => endpoint.teamId))]

/**
 * Which conversations a read reaches. The queue is the Inbox: it leaves out a
 * conversation nobody has answered yet — one an Outbox send opened, or one
 * holding only automated mail — which waits under Outbox › Sent until the
 * customer writes. `awaitingFirstReply` is that structural fact: set when such
 * a conversation is opened, and cleared by the database the moment an inbound
 * customer message lands in it (`sales_message_arrived`), in every team, before
 * or after its sales-lifecycle rollout. History reaches every conversation in
 * scope, and so does a lookup — a search, or one contact's conversations — so a
 * sent message stays findable while it waits.
 */
export type CommsConversationMembership = 'queue' | 'history'

export const commsConversationMembership = (criteria: CommsConversationCriteria): CommsConversationMembership =>
  criteria.search || criteria.contact ? 'history' : 'queue'

export const commsConversationWhere = (
  scope: CommsConversationScope,
  criteria: CommsConversationCriteria,
  membership: CommsConversationMembership = commsConversationMembership(criteria),
): Prisma.CommsConversationWhereInput => {
  const visible = scope.endpoints.map((endpoint) => endpoint.id)
  // Every predicate is its own AND term: spreading two conditions on the same
  // column into one object would let the second silently replace the first.
  const and: Prisma.CommsConversationWhereInput[] = [
    { streams: { some: { stream: { endpointId: { in: visible } } } } },
    { streams: { every: { stream: { endpointId: { in: visible } } } } },
  ]
  if (membership === 'queue') and.push({ awaitingFirstReply: false })
  if (criteria.endpointId) {
    and.push({ streams: { some: { stream: { endpointId: criteria.endpointId } } } })
  }
  if (criteria.lifecycle) and.push({ state: { in: [...COMMS_OPEN_STATES] } }, { streams: { some: { stream: {
    salesRelationship: { ...visibleSalesRelationship(scope.teamIds, visible), stage: criteria.lifecycle },
  } } } })
  if (criteria.teamId) {
    and.push({ streams: { some: { stream: { endpoint: { teamId: criteria.teamId } } } } })
  }
  if (criteria.search) {
    and.push({ OR: [
      { topic: { contains: criteria.search, mode: 'insensitive' } },
      { streams: { some: { stream: { customerAddress: {
        contains: criteria.search, mode: 'insensitive',
      } } } } },
      // A Facebook or Instagram customer is found by name: their address is a
      // Page-scoped id nobody types.
      { streams: { some: { stream: { customerDisplayName: {
        contains: criteria.search, mode: 'insensitive',
      } } } } },
      // The channel identity's own strings: its key, the name it reported and
      // an Instagram username (contact-identities/surfaces.md §7).
      { streams: { some: { stream: { identity: { OR: [
        { senderKey: { contains: criteria.search, mode: 'insensitive' } },
        { senderLabel: { contains: criteria.search, mode: 'insensitive' } },
        { handle: { contains: criteria.search, mode: 'insensitive' } },
      ] } } } } },
    ] })
  }
  if (criteria.contact) {
    and.push({ streams: { some: { stream: { identity: { contactId: criteria.contact } } } } })
  }
  if (criteria.contactIds) {
    and.push({ streams: { some: { stream: { identity: { contactId: { in: [...criteria.contactIds] } } } } } })
  }
  const view = criteria.view ?? 'all'
  if (view === 'mine') and.push({ assignedUserId: scope.actorUserId })
  else if (view === 'unassigned') and.push({ assignedUserId: null })
  else if (view === 'assigned') and.push({ assignedUserId: { not: null } })
  if (criteria.assignee) and.push({ assignedUserId: criteria.assignee })
  if (criteria.state === 'open') and.push({ state: { in: [...COMMS_OPEN_STATES] } })
  else if (criteria.state) and.push({ state: criteria.state })
  if (criteria.onlyUnreplied === 'true') and.push({ oldestNeedsReplyAt: { not: null } })
  if (criteria.since) and.push({ latestMessageAt: { gte: criteria.since } })
  if (criteria.until) and.push({ latestMessageAt: { lte: criteria.until } })
  return { organizationId: scope.organizationId, AND: and }
}

type SortKey = 'oldestNeedsReplyAt' | 'latestMessageAt'
type Direction = 'asc' | 'desc'

/**
 * Each Inbox order is one timestamp and a direction, nulls last, with the id
 * breaking ties the same way — so a keyset cursor is always (timestamp, id).
 */
const SORTS: Record<CommsConversationSort, { key: SortKey; direction: Direction }> = {
  waiting: { key: 'oldestNeedsReplyAt', direction: 'asc' },
  newest: { key: 'latestMessageAt', direction: 'desc' },
  oldest: { key: 'latestMessageAt', direction: 'asc' },
}

export const commsConversationOrder = (
  sort: CommsConversationSort,
): Prisma.CommsConversationOrderByWithRelationInput[] => {
  const { key, direction } = SORTS[sort]
  const first: Prisma.CommsConversationOrderByWithRelationInput = key === 'oldestNeedsReplyAt'
    ? { oldestNeedsReplyAt: { sort: direction, nulls: 'last' } }
    : { latestMessageAt: { sort: direction, nulls: 'last' } }
  return [first, { id: direction }]
}

/** The Inbox's default order: the oldest outstanding customer reply first, then by id. */
export const COMMS_INBOX_ORDER = commsConversationOrder('waiting')

const CursorSchema = z.object({
  binding: z.string().optional(),
  sort: CommsConversationSortSchema,
  at: z.string().datetime().nullable(),
  id: z.string().uuid(),
}).strict()
export type CommsConversationCursor = z.infer<typeof CursorSchema>

type CursorRow = { id: string; oldestNeedsReplyAt: Date | null; latestMessageAt: Date | null }

/** The position after `row`, carrying the order it was taken in. */
export const encodeCommsConversationCursor = (sort: CommsConversationSort, row: CursorRow, binding?: string): string =>
  Buffer.from(JSON.stringify({
    sort, binding,
    at: row[SORTS[sort].key]?.toISOString() ?? null,
    id: row.id,
  })).toString('base64url')

/**
 * A cursor for this order, or null — for a malformed cursor and for one taken
 * in another order alike, since a position in one order means nothing in
 * another.
 */
export const decodeCommsConversationCursor = (
  value: string,
  sort: CommsConversationSort,
  binding?: string,
): CommsConversationCursor | null => {
  try {
    const cursor = CursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
    return cursor.sort === sort && cursor.binding === binding ? cursor : null
  } catch {
    return null
  }
}

const keyIs = (key: SortKey, value: Date | null | Prisma.DateTimeNullableFilter): Prisma.CommsConversationWhereInput =>
  key === 'oldestNeedsReplyAt' ? { oldestNeedsReplyAt: value } : { latestMessageAt: value }

/** The rows after a cursor in its own order: later timestamps, then ties by id, then the nulls. */
export const commsConversationsAfter = (cursor: CommsConversationCursor): Prisma.CommsConversationWhereInput => {
  const { key, direction } = SORTS[cursor.sort]
  const beyondId = direction === 'asc' ? { gt: cursor.id } : { lt: cursor.id }
  if (!cursor.at) return { AND: [keyIs(key, null), { id: beyondId }] }
  const at = new Date(cursor.at)
  return { OR: [
    keyIs(key, direction === 'asc' ? { gt: at } : { lt: at }),
    { AND: [keyIs(key, at), { id: beyondId }] },
    keyIs(key, null),
  ] }
}

/** Open conversations under each Inbox view, optionally inside one team. */
export const countOpenCommsConversations = async (
  prisma: PrismaClient,
  scope: CommsConversationScope,
  teamId?: string,
): Promise<CommsConversationCounts> => {
  const groups = await prisma.commsConversation.groupBy({
    by: ['assignedUserId'],
    where: commsConversationWhere(scope, { state: 'open', teamId }),
    _count: { _all: true },
  })
  const counts = { all: 0, mine: 0, assigned: 0, unassigned: 0 }
  for (const { assignedUserId, _count } of groups) {
    counts.all += _count._all
    if (assignedUserId === null) counts.unassigned = _count._all
    else counts.assigned += _count._all
    if (assignedUserId === scope.actorUserId) counts.mine = _count._all
  }
  return counts
}
