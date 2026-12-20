import { Prisma, type PrismaClient } from '@prisma/client'
import { buildPage, decodeKeysetCursor, resolvePageLimit, type AgentDoneTriggerListQuery,
  type AgentTriggerListQuery, type AgentTriggerRecord, type PaginationMeta } from '@nessie/schemas'
import { doneOneOffScheduleWhere, liveTriggerWhere } from './trigger-done.js'
import { triggerReportsIntoThreadWhere } from './agent-trigger-route.js'
import { agentTriggerHolderWhere, agentTriggerScopeWhere, type AgentTriggerScope } from './trigger-access-scope.js'
import type { AgentTriggerHolder } from './personal-assistant-triggers.js'
import { mapTriggerRecord, TRIGGER_ADMIN_AUDIENCE } from './trigger-core.js'
import { EXPLICIT_START_DELIVERY } from './manual-trigger-delivery.js'

/**
 * An agent's triggers; on the Personal Assistant, only the ones `holder` set up
 * (`resolveAgentTriggerHolder`). `state: 'live'` leaves out the done one-off
 * schedules, which `listDoneAgentTriggers` pages.
 */
export const listAgentTriggers = async (
  prisma: PrismaClient,
  agentId: string,
  holder: AgentTriggerHolder = { authorUserId: null },
  query: AgentTriggerListQuery = {},
): Promise<AgentTriggerRecord[]> =>
  (await prisma.agentTrigger.findMany({
    where: query.state === 'live'
      ? { AND: [agentTriggerHolderWhere(agentId, holder), liveTriggerWhere] }
      : agentTriggerHolderWhere(agentId, holder),
    orderBy: { createdAt: 'asc' },
  })).map((trigger) => mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE))

/**
 * A page of an agent's done one-off schedules, newest first.
 *
 * They are paged because they only ever accumulate: every reminder an agent
 * was asked for leaves one. The count and the page read the same admitted
 * scope in one snapshot, as the delivery history does.
 */
export const listDoneAgentTriggers = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  agentId: string,
  holder: AgentTriggerHolder,
  query: AgentDoneTriggerListQuery,
): Promise<{ data: AgentTriggerRecord[]; meta: PaginationMeta }> => {
  const where: Prisma.AgentTriggerWhereInput = {
    AND: [
      agentTriggerHolderWhere(agentId, holder),
      doneOneOffScheduleWhere,
      // Filtered by where it reports, as every reader is told (D1).
      ...(query.threadId ? [triggerReportsIntoThreadWhere(query.threadId)] : []),
    ],
  }
  const cursor = decodeKeysetCursor(query.cursor)
  const backward = query.direction === 'backward'
  const boundary: Prisma.AgentTriggerWhereInput = cursor ? { OR: [
    { createdAt: backward ? { gt: cursor.createdAt } : { lt: cursor.createdAt } },
    { createdAt: cursor.createdAt, id: backward ? { gt: cursor.id } : { lt: cursor.id } },
  ] } : {}
  const limit = resolvePageLimit(query.limit)
  const readPage = (tx: Prisma.TransactionClient) => Promise.all([
    tx.agentTrigger.count({ where }),
    tx.agentTrigger.findMany({
      where: { AND: [where, boundary] },
      take: limit + 1,
      orderBy: [{ createdAt: backward ? 'asc' : 'desc' }, { id: backward ? 'asc' : 'desc' }],
    }),
  ])
  const [total, rows] = '$transaction' in prisma
    ? await prisma.$transaction(readPage, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead })
    : await readPage(prisma)
  const page = buildPage({ rows, total, limit, direction: query.direction, hasCursor: Boolean(cursor) })
  return {
    data: page.data.map((trigger) => mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE)),
    meta: page.meta,
  }
}

export const getAgentTrigger = async (
  prisma: PrismaClient,
  scope: AgentTriggerScope,
): Promise<AgentTriggerRecord | null> => {
  const trigger = await prisma.agentTrigger.findFirst({
    where: { AND: [agentTriggerScopeWhere(scope, true),
      { deliveries: { none: { source: EXPLICIT_START_DELIVERY } } }] },
  })
  return trigger ? mapTriggerRecord(trigger) : null
}

export const getAgentTriggerForHolder = async (
  prisma: PrismaClient, agentId: string, triggerId: string, holder: AgentTriggerHolder,
): Promise<AgentTriggerRecord | null> => {
  const trigger = await prisma.agentTrigger.findFirst({
    where: { id: triggerId, AND: [agentTriggerHolderWhere(agentId, holder)] },
  })
  return trigger ? mapTriggerRecord(trigger, TRIGGER_ADMIN_AUDIENCE) : null
}
