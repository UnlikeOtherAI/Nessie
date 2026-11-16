import type { Prisma } from '@prisma/client'
import {
  OUTBOX_LIMITS,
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
  const [groups, waiting] = await Promise.all([
    db.outboxItem.groupBy({ by: ['status'], where: outboxReadableWhere(scope), _count: { _all: true } }),
    db.outboxItem.groupBy({ by: ['requestId'], where: { AND: [outboxReadableWhere(scope), { status: 'to_review' }] },
      _count: { _all: true } }),
  ])
  const requests = waiting.length === 0 ? [] : await db.outboxRequest.findMany({
    where: { id: { in: waiting.map((row) => row.requestId) }, organizationId: scope.organizationId,
      teamId: scope.teamId },
    orderBy: { createdAt: 'desc' }, take: 20,
    select: { agent: { select: { name: true } }, id: true, title: true },
  })
  const count = new Map(waiting.map((row) => [row.requestId, row._count._all]))
  return {
    counts: countsOf(groups),
    requests: requests.map((request) => ({ agentName: request.agent.name, id: request.id, title: request.title,
      waiting: count.get(request.id) ?? 0 })),
  }
}

/** The order a person works a list in: the agent's order to review, soonest first when scheduled, newest sent. */
const ORDER: Record<OutboxView, Prisma.OutboxItemOrderByWithRelationInput[]> = {
  scheduled: [{ scheduledFor: 'asc' }, { id: 'asc' }],
  sent: [{ sentAt: { nulls: 'first', sort: 'desc' } }, { id: 'asc' }],
  skipped: [{ skippedAt: 'desc' }, { id: 'asc' }],
  to_review: [{ createdAt: 'asc' }, { id: 'asc' }],
  with_agent: [{ sentBackAt: 'desc' }, { id: 'asc' }],
}

/** The time a list is read by: when it was prepared, scheduled for, sent, skipped or sent back. */
const viewTimeWhere = (
  view: OutboxView | undefined, range: { gte?: Date; lte?: Date },
): Prisma.OutboxItemWhereInput => {
  switch (view) {
    case 'scheduled': return { scheduledFor: range }
    case 'skipped': return { skippedAt: range }
    case 'to_review': return { createdAt: range }
    case 'with_agent': return { sentBackAt: range }
    default: return { sentAt: range }
  }
}

/**
 * How one read narrows a list beyond its query: whose items (`readable`, the
 * team's for a person by default; an agent's from `outboxAgentReadableWhere`),
 * a time window on the list's own time, and a page.
 */
export type OutboxListOptions = {
  readable?: Prisma.OutboxItemWhereInput
  since?: Date
  until?: Date
  offset?: number
  limit?: number
}

export const listOutboxItems = async (
  db: OutboxDb, scope: OutboxTeamScope, query: OutboxListQuery, options: OutboxListOptions = {},
): Promise<{ rows: OutboxItemRow[]; truncated: boolean }> => {
  const view = query.view ?? (query.conversationId ? undefined : 'to_review')
  const limit = Math.min(options.limit ?? OUTBOX_LIMITS.listItems, OUTBOX_LIMITS.listItems)
  const range = { ...(options.since ? { gte: options.since } : {}), ...(options.until ? { lte: options.until } : {}) }
  const rows = await db.outboxItem.findMany({
    where: { AND: [
      outboxListWhere(options.readable ?? outboxReadableWhere(scope), { ...query, view }),
      ...(options.since || options.until ? [viewTimeWhere(view, range)] : []),
    ] },
    include: outboxItemInclude,
    orderBy: view ? ORDER[view] : [{ sentAt: 'desc' }],
    ...(options.offset ? { skip: options.offset } : {}),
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
