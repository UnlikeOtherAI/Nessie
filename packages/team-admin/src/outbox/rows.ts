import { Prisma } from '@prisma/client'
import { outboxStatusesOfView, type OutboxView } from '@nessie/schemas'

import { OutboxError, outboxItemNotFound, type OutboxDb, type OutboxScope } from './errors.js'

/**
 * Who reads an Outbox item (docs/standards/clients-outbox.md → "Who may do
 * what"): inside the selected team, anyone who may answer on the account it
 * leaves from — a responder or manager grant on its channel — and the person
 * whose request it answers. Narrowing to one request is a filter the reader
 * asks for, never a default.
 */
export const outboxReadableWhere = (scope: OutboxScope): Prisma.OutboxItemWhereInput => ({
  organizationId: scope.organizationId,
  teamId: scope.teamId,
  OR: [
    { endpoint: { teamId: scope.teamId, grants: { some: { userId: scope.userId } } } },
    { request: { requestedByUserId: scope.userId } },
  ],
})

/** The reader's items in one list, optionally one request's; predicates are ANDed, never spread. */
export const outboxListWhere = (
  scope: OutboxScope, filter: { view?: OutboxView; request?: string; conversationId?: string },
): Prisma.OutboxItemWhereInput => ({
  AND: [
    outboxReadableWhere(scope),
    ...(filter.view ? [{ status: { in: outboxStatusesOfView(filter.view) } }] : []),
    ...(filter.request ? [{ requestId: filter.request }] : []),
    ...(filter.conversationId ? [{ conversationId: filter.conversationId }] : []),
  ],
})

export const outboxItemInclude = {
  request: {
    select: {
      id: true, title: true, agentId: true, requestedByUserId: true, threadId: true, cardMessageId: true,
      agent: { select: { id: true, name: true } },
    },
  },
  endpoint: { select: { id: true, address: true, label: true, provider: true, status: true, teamId: true } },
} satisfies Prisma.OutboxItemInclude

export type OutboxItemRow = Prisma.OutboxItemGetPayload<{ include: typeof outboxItemInclude }>

export const loadOutboxItem = async (db: OutboxDb, scope: OutboxScope, id: string): Promise<OutboxItemRow> => {
  const row = await db.outboxItem.findFirst({ where: { AND: [{ id }, outboxReadableWhere(scope)] },
    include: outboxItemInclude })
  if (!row) throw outboxItemNotFound()
  return row
}

/** The item held for the rest of the transaction; another team's answers exactly as a missing one does. */
export const lockOutboxItem = async (
  tx: Prisma.TransactionClient, scope: OutboxScope, id: string,
): Promise<OutboxItemRow> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM outbox_items WHERE id = ${id}::uuid FOR UPDATE`)
  return loadOutboxItem(tx, scope, id)
}

/** The channels the reader may send from: a responder or manager grant on an active one. */
export const outboxSendableEndpoints = async (
  db: OutboxDb, scope: OutboxScope, endpointIds: readonly string[],
): Promise<ReadonlySet<string>> => {
  if (endpointIds.length === 0) return new Set()
  const grants = await db.commsEndpointGrant.findMany({
    where: { userId: scope.userId, endpointId: { in: [...new Set(endpointIds)] },
      endpoint: { organizationId: scope.organizationId, teamId: scope.teamId, status: 'active' } },
    select: { endpointId: true },
  })
  return new Set(grants.map((grant) => grant.endpointId))
}

/** The answer a person gave against the revision they saw; anything newer is refused, never merged. */
export const requireOutboxRevision = (row: { revision: number }, expectedRevision: number): void => {
  if (row.revision !== expectedRevision) {
    throw new OutboxError('OUTBOX_REVISION_CONFLICT', 'The message changed since you opened it',
      { revision: row.revision })
  }
}

/** The answer is refused unless the item is in one of these states. */
export const requireOutboxStatus = (row: { status: string }, allowed: readonly string[]): void => {
  if (!allowed.includes(row.status)) {
    throw new OutboxError('OUTBOX_NOT_ANSWERABLE', `The message is ${row.status.replace('_', ' ')}`,
      { status: row.status })
  }
}
