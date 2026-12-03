import type { Prisma, PrismaClient } from '@prisma/client'
import { TICKET_WORK_TERMINAL_STATUSES } from '@nessie/schemas'

import { requestExecutorCodingSessionCloseForSessionsInTransaction } from './executor-coding-session-closes.js'
import { addTicketWorkCostInTransaction } from './executor-standing-policy-limits.js'
import { ticketWorkSessionOriginEntry, ticketWorkSessionOriginsOf,
  ticketWorkSessionOwner } from './ticket-work-session-origins.js'

type SessionStart = {
  executorId: string; now?: Date; policyId?: string; actorUserId?: string; contextId?: string
  role?: 'reviewer'; sessionId: string; workId: string; totalCostUsd?: number
}

const terminal = new Set<string>(TICKET_WORK_TERMINAL_STATUSES)

/** A receipt may arrive after its worker has stopped. Both it and the worker serialize with teardown. */
export const recordTicketWorkSessionStart = async (
  tx: Prisma.TransactionClient, start: SessionStart, options?: { onlyAfterTeardown: true },
): Promise<boolean> => {
  const { sessionId, workId } = start
  await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${workId}::uuid FOR NO KEY UPDATE`
  const work = await tx.agentTicketWork.findUnique({ where: { id: workId }, select: {
    agentId: true, policyId: true, taskId: true, status: true, stateReason: true,
    sessionIds: true, sessionOrigins: true, sessionCosts: true,
  } })
  if (!work) return false
  const released = terminal.has(work.status) || work.stateReason === 'trigger_disabled'
  if (!released && options?.onlyAfterTeardown) return false
  const old = ticketWorkSessionOriginsOf(work.sessionOrigins)[sessionId]
  const recorded = work.sessionIds.includes(sessionId)
  // A heartbeat, release or agent close already retired this ID. A retry keeps its history.
  const live = !released && (recorded || !old)
  const first = ticketWorkSessionOriginEntry(sessionId, {
    executorId: start.executorId, startedAt: start.now ?? new Date(),
    ...(start.policyId ? { policyId: start.policyId } : {}),
    ...(start.actorUserId ? { actorUserId: start.actorUserId, contextId: start.contextId } : {}),
    ...(start.role ? { role: start.role } : {}),
  })
  const origin = old ?? ticketWorkSessionOriginsOf(first)[sessionId]
  // A late receipt carries the namespace; the observing worker also knows the role it requested.
  if (!old || (released && start.role && !old.role && old.executorId === start.executorId)) {
    const entry = old ? { [sessionId]: { ...old, role: start.role } } : first
    await tx.$executeRaw`UPDATE agent_ticket_work SET session_origins = session_origins || ${JSON.stringify(entry)}::jsonb,
      updated_at = now() WHERE id = ${workId}::uuid`
  }
  if (live !== recorded) {
    await tx.agentTicketWork.update({ where: { id: workId }, data: {
      sessionIds: live ? { push: sessionId } : work.sessionIds.filter(id => id !== sessionId),
    } })
  }
  if (!released) return live
  if (!old || recorded) {
    const owner = await ticketWorkSessionOwner(tx, origin, work)
    if (owner) await requestExecutorCodingSessionCloseForSessionsInTransaction(tx, {
      executorId: origin?.executorId ?? start.executorId, owner, reason: work.stateReason === 'trigger_disabled'
        ? 'trigger_changed' : 'ticket_left_flow', requestedByUserId: null, sessionIds: [sessionId],
    })
  }
  const costs = work.sessionCosts as Record<string, number> | null
  const previous = costs?.[sessionId] ?? 0
  if (typeof start.totalCostUsd === 'number' && Number.isFinite(start.totalCostUsd) && start.totalCostUsd > previous) {
    await tx.agentTicketWork.update({ where: { id: workId },
      data: { sessionCosts: { ...costs, [sessionId]: start.totalCostUsd } } })
    await addTicketWorkCostInTransaction(tx, { workId, deltaUsd: start.totalCostUsd - previous })
  }
  return false
}

export const appendTicketWorkSession = (prisma: PrismaClient, start: SessionStart): Promise<boolean> =>
  prisma.$transaction(tx => recordTicketWorkSessionStart(tx, start))
