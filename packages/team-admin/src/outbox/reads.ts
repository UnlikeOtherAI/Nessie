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

import { OutboxError, type OutboxDb, type OutboxScope } from './errors.js'
import { outboxItemInclude, outboxListWhere, outboxReadableWhere, type OutboxItemRow } from './rows.js'

/**
 * What a reader sees of the Outbox (docs/standards/clients-outbox.md): the
 * size of each list, the requests with messages waiting, one list's items in
 * the order a person works them, and one request for its card. Every read is
 * the reader's own items in the selected team.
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

export const outboxSummary = async (db: OutboxDb, scope: OutboxScope): Promise<OutboxSummary> => {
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

export const listOutboxItems = async (
  db: OutboxDb, scope: OutboxScope, query: OutboxListQuery,
): Promise<{ rows: OutboxItemRow[]; truncated: boolean }> => {
  const view = query.view ?? (query.conversationId ? undefined : 'to_review')
  const rows = await db.outboxItem.findMany({
    where: outboxListWhere(scope, { ...query, view }),
    include: outboxItemInclude,
    orderBy: view ? ORDER[view] : [{ sentAt: 'desc' }],
    take: OUTBOX_LIMITS.listItems + 1,
  })
  return { rows: rows.slice(0, OUTBOX_LIMITS.listItems), truncated: rows.length > OUTBOX_LIMITS.listItems }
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
