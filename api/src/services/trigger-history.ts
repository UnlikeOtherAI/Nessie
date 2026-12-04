import { Prisma, type PrismaClient } from '@prisma/client'
import { buildPage, decodeKeysetCursor, resolvePageLimit, type PaginationParams } from '@nessie/schemas'
import { agentTriggerScopeWhere, type AgentTriggerScope } from '@nessie/team-admin'
import { mapTriggerDeliveryRecord } from './trigger-shared.js'

/** Count and page through the same admitted trigger scope, in stable newest-first order. */
export const listTriggerDeliveryHistory = async (
  prisma: PrismaClient, scope: AgentTriggerScope, query: PaginationParams,
) => {
  const where: Prisma.AgentTriggerDeliveryWhereInput = { trigger: agentTriggerScopeWhere(scope, true) }
  const cursor = decodeKeysetCursor(query.cursor)
  const backward = query.direction === 'backward'
  const boundary: Prisma.AgentTriggerDeliveryWhereInput = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const limit = resolvePageLimit(query.limit)
  const [total, rows] = await prisma.$transaction([
    prisma.agentTriggerDelivery.count({ where }),
    prisma.agentTriggerDelivery.findMany({ where: { AND: [where, boundary] }, take: limit + 1,
      include: { run: { select: { id: true, status: true } } },
      orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }] }),
  ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
  const page = buildPage({ rows, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
  return { data: page.data.map(mapTriggerDeliveryRecord), meta: page.meta }
}
