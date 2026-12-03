import type { Prisma, PrismaClient } from '@prisma/client'
import { agentClosedTicketWorkSessions,
  ticketWorkSessionOriginsOf, ticketWorkSessionOwner, ticketWorkStartReceiptsOf } from '@nessie/executor-manage'
import { EXECUTOR_CODING_SESSION_REPORT_MAXIMUM, ExecutorLocalMcpReportSchema, type TicketWorkSessionOrigin } from '@nessie/schemas'
import { ticketWorkReviewTitle, type TicketWorkCodingScope } from './ticket-work-coding-scope.js'

type Role = 'implementer' | 'reviewer'
export type TicketSession = { sessionId: string; role: Role; status: string }
export const unconfirmedSession = (role: Role) =>
  `The computer has yet to confirm this ticket’s ${role} session. Wait for its next report before starting another.`

/** Only the bound local Computer can confirm a retained ID without its original owner stamp. */
export const localTicketSessions = (prisma: PrismaClient, scope: TicketWorkCodingScope,
  bindingAvailable: (tx: Prisma.TransactionClient) => Promise<boolean>) => prisma.$transaction(async tx => {
  if (!await bindingAvailable(tx)) return null
  await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${scope.workId}::uuid FOR UPDATE`
  const work = await tx.agentTicketWork.findFirstOrThrow({ where: { id: scope.workId, agentId: scope.agentId,
    taskId: scope.taskId, status: 'active' }, select: { agentId: true, taskId: true, policyId: true,
    sessionOrigins: true, sessionIds: true, lastObservedTurn: true, updatedAt: true } })
  const executor = await tx.executor.findUniqueOrThrow({ where: { id: scope.executorId },
    select: { localMcp: true, localMcpObservedAt: true } })
  const bridge = ExecutorLocalMcpReportSchema.safeParse(executor.localMcp).data?.find(row => row.server === 'coding-sessions')
  const reports = bridge?.codingSessions ?? []
  // A full page can omit an open session. An unread bridge or a report older than the record cannot settle it either.
  const completeAt = bridge?.codingSessions && reports.length < EXECUTOR_CODING_SESSION_REPORT_MAXIMUM
    ? Math.min(Date.parse(bridge.observedAt), executor.localMcpObservedAt?.getTime() ?? 0) : 0
  const receipts = ticketWorkStartReceiptsOf(work.sessionOrigins)
  const ids = new Set([...work.sessionIds, ...Object.keys(receipts), ...reports.map(row => row.sessionId)])
  const closes = await tx.executorCodingSessionCloseRequest.findMany({ where: { executorId: scope.executorId,
    ownerKey: scope.ownerKey, sessionId: { in: [...ids] } }, select: { sessionId: true, resolvedAt: true } })
  const withdrawn = new Set([...agentClosedTicketWorkSessions(work.lastObservedTurn),
    ...closes.map(row => row.sessionId)])
  const closing = new Set(closes.filter(row => !row.resolvedAt).map(row => row.sessionId))
  const origins = ticketWorkSessionOriginsOf(work.sessionOrigins)
  const live: TicketSession[] = []
  const uncertain = new Set<Role>()
  const confirmed: Record<string, TicketWorkSessionOrigin> = {}
  const recovered: string[] = []
  for (const id of ids) {
    const retained = work.sessionIds.includes(id)
    const receipt = receipts[id]
    const origin = origins[id] ?? receipt?.origin
    const hasOrigin = work.sessionOrigins !== null && typeof work.sessionOrigins === 'object' && Object.hasOwn(work.sessionOrigins, id)
    if (origin && (origin.executorId !== scope.executorId
      || origin.actorUserId && origin.actorUserId !== scope.actorUserId
      || origin.contextId && origin.contextId !== scope.contextId)) continue
    const reportsForId = reports.filter(row => row.sessionId === id)
    if (reportsForId.some(row => row.ownerKey !== scope.ownerKey || row.origin === 'external' || row.agent === 'terminal')) continue
    const report = reportsForId[0]
    if (report?.status === 'closed' || !report && completeAt > (origin ? Date.parse(origin.startedAt) : work.updatedAt.getTime())) continue
    if (receipt) {
      // A local start may have succeeded before its worker identified the role.
      if (!receipt.released) {
        uncertain.add('implementer')
        uncertain.add('reviewer')
      }
      continue
    }
    const role = origin?.role ?? (!origin && report?.title === ticketWorkReviewTitle(scope.title) ? 'reviewer' : 'implementer')
    if (withdrawn.has(id)) {
      if (closing.has(id)) uncertain.add(role)
      continue
    }
    if (hasOrigin && !retained) continue
    if (hasOrigin && !origin) { uncertain.add(role); continue }
    if (origin?.actorUserId && origin.contextId) {
      live.push({ sessionId: id, role, status: report?.status ?? 'starting' })
      continue
    }
    if (origin?.policyId) {
      const historical = await ticketWorkSessionOwner(tx, origin, work)
      if (!historical || historical.contextId !== scope.contextId
        || historical.actorUserId !== scope.actorUserId) continue
    }
    if (!report) {
      if (retained) uncertain.add(role)
      continue
    }
    if (!retained && role !== 'reviewer' && report.title !== scope.title) continue
    confirmed[id] = { ...origin, executorId: scope.executorId, actorUserId: scope.actorUserId,
      contextId: scope.contextId, startedAt: origin?.startedAt ?? report.updatedAt,
      ...(role === 'reviewer' ? { role } : {}) }
    if (!retained) recovered.push(id)
    live.push({ sessionId: id, role, status: report.status })
  }
  if (Object.keys(confirmed).length) {
    await tx.$executeRaw`UPDATE agent_ticket_work SET session_origins = session_origins || ${JSON.stringify(confirmed)}::jsonb,
      session_ids = session_ids || ${recovered}::text[], updated_at = now() WHERE id = ${scope.workId}::uuid`
  }
  return { recorded: live.map(row => row.sessionId), live, uncertain }
})
