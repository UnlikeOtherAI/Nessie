import type { Prisma, PrismaClient } from '@prisma/client'
import { TICKET_WORK_TERMINAL_STATUSES } from '@nessie/schemas'

import { requestExecutorCodingSessionCloseForSessionsInTransaction } from './executor-coding-session-closes.js'
import { addTicketWorkCostInTransaction } from './executor-standing-policy-limits.js'
import { ticketWorkSessionOriginEntry, ticketWorkSessionOriginsOf,
  ticketWorkSessionOwner, ticketWorkStartReceiptsOf } from './ticket-work-session-origins.js'

type SessionStart = {
  executorId: string; agentId?: string; now?: Date; policyId?: string; actorUserId?: string; contextId?: string
  role?: 'reviewer'; sessionId: string; workId: string; totalCostUsd?: number
}

const terminal = new Set<string>(TICKET_WORK_TERMINAL_STATUSES)

/** A receipt may arrive after its worker has stopped. Both it and the worker serialize with teardown. */
export const recordTicketWorkSessionStart = async (
  tx: Prisma.TransactionClient, start: SessionStart,
  source: 'worker' | 'receipt' | 'report' | 'dispatch' | 'withdrawn' | 'closed' = 'worker',
): Promise<boolean> => {
  const { sessionId, workId } = start
  await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${workId}::uuid FOR NO KEY UPDATE`
  const work = await tx.agentTicketWork.findUnique({ where: { id: workId }, select: {
    agentId: true, policyId: true, taskId: true, status: true, stateReason: true,
    sessionIds: true, sessionOrigins: true, sessionCosts: true,
  } })
  if (!work || (start.agentId && work.agentId !== start.agentId)) return false
  const observed = ticketWorkSessionOriginsOf(work.sessionOrigins)[sessionId]
  const receipt = ticketWorkStartReceiptsOf(work.sessionOrigins)[sessionId]
  const original = observed ?? receipt?.origin
  if (original && (original.executorId !== start.executorId
    || (original.actorUserId && original.actorUserId !== start.actorUserId)
    || (original.contextId && original.contextId !== start.contextId))) return false
  // A bridge report can recover an unknown start by title. A receipt already identifies this
  // command, but its title is mutable and cannot assign a missing role to it.
  if (source === 'report' && receipt) return false
  const ended = terminal.has(work.status) || work.stateReason === 'trigger_disabled'
  const withdrawn = source === 'withdrawn' || (source === 'dispatch' && work.status !== 'active')
  const recorded = work.sessionIds.includes(sessionId)
  const released = ended || withdrawn || source === 'closed' || receipt?.released === true || (observed !== undefined && !recorded)
  const live = !released && (source !== 'receipt' || recorded)
  const first = ticketWorkSessionOriginEntry(sessionId, {
    executorId: start.executorId, startedAt: start.now ?? new Date(),
    ...(start.policyId ? { policyId: start.policyId } : {}),
    ...(start.actorUserId ? { actorUserId: start.actorUserId, contextId: start.contextId } : {}),
    ...(start.role ? { role: start.role } : {}),
  })
  const origin = original ?? ticketWorkSessionOriginsOf(first)[sessionId]
  // A successful receipt is sufficient for cleanup and costing, even if its worker never returns.
  // A stamped dispatch or its worker identifies the role. An older receipt alone cannot.
  if (!observed && (!receipt || source !== 'receipt' || (ended && !receipt.released))) {
    const entry = source === 'receipt'
      ? { startReceipt: origin, released: Boolean(released) }
      : { ...origin, ...(start.role ? { role: start.role } : {}) }
    await tx.$executeRaw`UPDATE agent_ticket_work
      SET session_origins = session_origins || ${JSON.stringify({ [sessionId]: entry })}::jsonb, updated_at = now()
      WHERE id = ${workId}::uuid`
  }
  if (live !== recorded) {
    await tx.agentTicketWork.update({ where: { id: workId }, data: {
      sessionIds: live ? { push: sessionId } : work.sessionIds.filter(id => id !== sessionId),
    } })
  }
  if ((ended || withdrawn) && !receipt?.released && (!observed || recorded)) {
    const owner = await ticketWorkSessionOwner(tx, origin, work)
    if (owner) await requestExecutorCodingSessionCloseForSessionsInTransaction(tx, {
      executorId: start.executorId, owner, reason: work.stateReason === 'trigger_disabled'
        ? 'trigger_changed' : withdrawn && !ended ? 'access_revoked' : 'ticket_left_flow',
      requestedByUserId: null, sessionIds: [sessionId],
    })
  }
  const costs = work.sessionCosts as Record<string, number> | null
  const previous = costs?.[sessionId] ?? 0
  if (typeof start.totalCostUsd === 'number' && Number.isFinite(start.totalCostUsd) && start.totalCostUsd > previous) {
    await tx.agentTicketWork.update({ where: { id: workId },
      data: { sessionCosts: { ...costs, [sessionId]: start.totalCostUsd } } })
    await addTicketWorkCostInTransaction(tx, { workId, deltaUsd: start.totalCostUsd - previous })
  }
  return live
}

export const appendTicketWorkSession = (
  prisma: PrismaClient, start: SessionStart, source: 'worker' | 'report' = 'worker',
): Promise<boolean> => prisma.$transaction(tx => recordTicketWorkSessionStart(tx, start, source))
