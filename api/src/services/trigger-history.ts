import { Prisma, type PrismaClient } from '@prisma/client'
import { buildPage, decodeKeysetCursor, resolvePageLimit, type PaginationMeta, type PaginationParams } from '@nessie/schemas'
import { manualStartDeliveryWhere, ownManualStartDeliveryWhere, withoutManualStarts } from './manual-start-visibility.js'
import { triggerOperationWhere, type TriggerOperationScope } from './trigger-operation-scope.js'
import { mapTriggerDeliveryRecord } from './trigger-shared.js'

const historyPredicates = (scope: TriggerOperationScope) => {
  const viewerUserId = scope.viewerUserId ?? null
  const ownManualStart = scope.teamId && viewerUserId ? ownManualStartDeliveryWhere({
    organizationId: scope.organizationId, teamId: scope.teamId, userId: viewerUserId,
  }) : undefined
  const trigger = triggerOperationWhere({ ...scope, viewerUserId }, { OR: [
    withoutManualStarts,
    ...(ownManualStart ? [{ deliveries: { some: ownManualStart } }] : []),
  ] })
  const delivery: Prisma.AgentTriggerDeliveryWhereInput = {
    trigger,
    historyAudience: { in: triggerHistoryAudiences(viewerUserId) },
    OR: [
      { source: null },
      { NOT: manualStartDeliveryWhere },
      ...(ownManualStart ? [ownManualStart] : []),
    ],
  }
  return { trigger, delivery }
}

export const triggerDeliveryHistoryWhere = (scope: TriggerOperationScope): Prisma.AgentTriggerDeliveryWhereInput =>
  historyPredicates(scope).delivery

export const triggerHistoryAudiences = (viewerUserId: string | null): string[] =>
  viewerUserId === null ? ['team'] : ['team', viewerUserId]

type DeliveryHistoryPage = { data: ReturnType<typeof mapTriggerDeliveryRecord>[]; meta: PaginationMeta }
type InternalHistoryScope = TriggerOperationScope & { teamId?: never; viewerUserId?: never }

/** Count and page through the same admitted trigger scope, in stable newest-first order. */
export function listTriggerDeliveryHistory(
  prisma: PrismaClient, scope: InternalHistoryScope, query: PaginationParams,
): Promise<DeliveryHistoryPage>
export function listTriggerDeliveryHistory(
  prisma: PrismaClient, scope: TriggerOperationScope, query: PaginationParams,
): Promise<DeliveryHistoryPage | null>
export async function listTriggerDeliveryHistory(
  prisma: PrismaClient, scope: TriggerOperationScope, query: PaginationParams,
): Promise<DeliveryHistoryPage | null> {
  const { trigger: source, delivery: where } = historyPredicates(scope)
  const cursor = decodeKeysetCursor(query.cursor)
  const backward = query.direction === 'backward'
  const boundary: Prisma.AgentTriggerDeliveryWhereInput = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const limit = resolvePageLimit(query.limit)
  const [trigger, total, rows] = await prisma.$transaction([
    prisma.agentTrigger.findFirst({ where: source, select: { id: true } }),
    prisma.agentTriggerDelivery.count({ where }),
    prisma.agentTriggerDelivery.findMany({ where: { AND: [where, boundary] }, take: limit + 1,
      include: { run: { select: { id: true, status: true } } },
      orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }] }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  if (!trigger && scope.viewerUserId !== undefined) return null
  const page = buildPage({ rows, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
  return { data: page.data.map(mapTriggerDeliveryRecord), meta: page.meta }
}
