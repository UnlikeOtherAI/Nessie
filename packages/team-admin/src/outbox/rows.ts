import { commsHumanResponderWhere } from '../comms-human-reply.js'
import { Prisma } from '@prisma/client'
import { commsEndpointAudienceWhere } from '@nessie/runtime'
import { outboxStatusesOfView, type OutboxView } from '@nessie/schemas'

import { visibleSalesRelationship } from '../comms-conversation-query.js'
import { sharedClientsEndpointWhere } from '../personal-sms-scope.js'
import { OutboxError, outboxItemNotFound, type OutboxDb, type OutboxScope, type OutboxTeamScope } from './errors.js'

/**
 * Who reads an Outbox item (docs/standards/clients-outbox.md → "Who may do
 * what"): every member of the selected team, as every member reads the Inbox.
 * The predicate is a parameter of the list and the item read, so an agent's
 * reader (`outboxAgentReadableWhere`) goes through the same functions.
 */
type OutboxReader = OutboxTeamScope & { userId?: string }

const outboxEndpointAudience = (scope: OutboxReader): Prisma.CommsEndpointWhereInput =>
  scope.userId ? commsEndpointAudienceWhere(scope.userId) : { grantRequired: false }

export const outboxReadableWhere = (scope: OutboxReader): Prisma.OutboxItemWhereInput => ({
  organizationId: scope.organizationId,
  teamId: scope.teamId,
  endpoint: { ...outboxEndpointAudience(scope), ...sharedClientsEndpointWhere },
})

/**
 * Who answers an item without sending it — edits, skips, takes back, cancels a
 * schedule or sends it back: anyone with a responder or manager grant on the
 * account it was prepared on, and the person whose request it answers.
 * Sending and scheduling need a live grant on the chosen sender.
 */
export const outboxAnswerableWhere = (scope: OutboxScope): Prisma.OutboxItemWhereInput => ({
  AND: [outboxReadableWhere(scope)],
  OR: [
    { endpoint: { teamId: scope.teamId, ...commsHumanResponderWhere(scope.userId) } },
    { request: { requestedByUserId: scope.userId } },
  ],
})

/**
 * What an agent reads: the items on the Clients channels it was added to, and
 * the requests it made itself, inside the selected team.
 */
export const outboxAgentReadableWhere = (
  scope: OutboxTeamScope & { agentId: string; endpointIds: readonly string[] },
): Prisma.OutboxItemWhereInput => ({
  AND: [outboxReadableWhere(scope)],
  OR: [
    { emailSenderEndpointId: { in: [...scope.endpointIds] } },
    { emailSenderEndpointId: null, endpointId: { in: [...scope.endpointIds] } },
    { request: { agentId: scope.agentId }, endpoint: { grantRequired: false } },
  ],
})

/** One list's items, optionally one request's or conversation's; predicates are ANDed, never spread. */
export const outboxListWhere = (
  readable: Prisma.OutboxItemWhereInput,
  filter: { view?: OutboxView; request?: string; conversationId?: string },
): Prisma.OutboxItemWhereInput => ({
  AND: [
    readable,
    ...(filter.view ? [{ status: { in: outboxStatusesOfView(filter.view) } }] : []),
    ...(filter.request ? [{ requestId: filter.request }] : []),
    ...(filter.conversationId ? [{ conversationId: filter.conversationId }] : []),
  ],
})

export const outboxItemInclude = {
  salesRelationship: { select: { stage: true, team: { select: { salesStages: true } } } },
  request: {
    select: {
      id: true, title: true, agentId: true, requestedByUserId: true, threadId: true, cardMessageId: true,
      agent: { select: { id: true, name: true } },
    },
  },
  endpoint: { select: { team: { select: { outboxTrackingEnabled: true } }, id: true,
    address: true, label: true, provider: true, status: true, teamId: true } },
} satisfies Prisma.OutboxItemInclude

export const readableOutboxEndpointIds = async (db: OutboxDb, scope: OutboxReader): Promise<string[]> =>
  (await db.commsEndpoint.findMany({
    where: { organizationId: scope.organizationId, teamId: scope.teamId, ...outboxEndpointAudience(scope),
      ...sharedClientsEndpointWhere },
    select: { id: true },
  })).map(row => row.id)

/** Request ownership gives an agent the item, but only its channel coverage gives it derived evidence. */
export const outboxStageScope = async (db: OutboxDb, scope: OutboxReader, endpointIds?: readonly string[]) =>
  visibleSalesRelationship([scope.teamId], endpointIds ?? await readableOutboxEndpointIds(db, scope))

export const outboxVisibleInclude = (where: Prisma.SalesRelationshipWhereInput) => ({
  ...outboxItemInclude, salesRelationship: { ...outboxItemInclude.salesRelationship, where },
})

export type OutboxItemRow = Prisma.OutboxItemGetPayload<{ include: typeof outboxItemInclude }>

export const loadOutboxItem = async (
  db: OutboxDb, scope: OutboxReader, id: string, readable?: Prisma.OutboxItemWhereInput,
    evidenceEndpointIds?: readonly string[],
): Promise<OutboxItemRow> => {
  const stage = await outboxStageScope(db, scope, evidenceEndpointIds ?? (readable ? [] : undefined))
  const row = await db.outboxItem.findFirst({
    where: { AND: [
      { id, organizationId: scope.organizationId, teamId: scope.teamId },
      readable ?? outboxReadableWhere(scope),
    ] },
    include: outboxVisibleInclude(stage),
  })
  if (!row) throw outboxItemNotFound()
  return row
}

/**
 * The item held for the rest of the transaction, for an answer: another
 * team's answers exactly as a missing one does, and one the person may read
 * but not answer is refused as theirs to read only.
 */
export const lockOutboxItem = async (
  tx: Prisma.TransactionClient, scope: OutboxScope, id: string,
): Promise<OutboxItemRow> => {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM outbox_items WHERE id = ${id}::uuid FOR UPDATE`)
  const row = await loadOutboxItem(tx, scope, id)
  if (await tx.outboxItem.count({ where: { AND: [{ id }, outboxAnswerableWhere(scope)] } }) === 0) {
    throw new OutboxError('OUTBOX_NOT_AUTHORIZED', 'Only people who answer on this account, and the person who '
      + 'asked for it, can change this message')
  }
  return row
}

/** The channels the reader may send from: a responder or manager grant on an active one. */
export const outboxSendableEndpoints = async (
  db: OutboxDb, scope: OutboxScope, endpointIds: readonly string[],
): Promise<ReadonlySet<string>> => {
  if (endpointIds.length === 0) return new Set()
  const endpoints = await db.commsEndpoint.findMany({
    where: { id: { in: [...new Set(endpointIds)] }, organizationId: scope.organizationId, teamId: scope.teamId,
      AND: [{ OR: [{ provider: { not: 'apple_business' } }, { grants: { some: {
        userId: scope.userId, role: { in: ['responder', 'manager'] } } } }] }],
      status: 'active', ...sharedClientsEndpointWhere, ...commsHumanResponderWhere(scope.userId) },
    select: { id: true },
  })
  return new Set(endpoints.map(endpoint => endpoint.id))
}

/**
 * The items the reader may change without sending (`outboxAnswerableWhere`),
 * for the view to say so per item — the same predicate `lockOutboxItem`
 * refuses an answer by, so the screen never offers a control that fails.
 */
export const outboxAnswerableItems = async (
  db: OutboxDb, scope: OutboxScope, itemIds: readonly string[],
): Promise<ReadonlySet<string>> => {
  if (itemIds.length === 0) return new Set()
  const rows = await db.outboxItem.findMany({
    where: { AND: [{ id: { in: [...new Set(itemIds)] } }, outboxAnswerableWhere(scope)] }, select: { id: true },
  })
  return new Set(rows.map((row) => row.id))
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
