import type { Prisma } from '@prisma/client'
import { agentClosedTicketWorkSessions } from './ticket-work-session-observations.js'
import { ticketWorkSessionOriginsOf, ticketWorkSessionOwner, ticketWorkStartReceiptsOf } from './ticket-work-session-origins.js'
import { unresolvedLocalStartWhere } from './local-ticket-start-outcome.js'
import { ExecutorError, EXECUTOR_ERROR_CODES } from './executor-errors.js'
import { EXECUTOR_CODING_SESSION_REPORT_MAXIMUM, ExecutorLocalMcpReportSchema, ticketWorkCodingSessionContext, type TicketWorkSessionOrigin } from '@nessie/schemas'
type TicketScope = {
  organizationId: string; agentId: string; actorUserId: string; executorId: string
  taskId: string; workId: string; contextId: string; ownerKey: string
}

type Role = 'implementer' | 'reviewer'
export type TicketSession = { sessionId: string; role: Role; status: string }
export const unconfirmedSession = (role: Role) =>
  `The ticket has yet to confirm its ${role} session. Reconcile the previous start before starting another.`

/** An old session can lose its origin row while the ticket's start audit still records its original role. */
const auditedStartRoles = async (tx: Prisma.TransactionClient, scope: TicketScope, ids: string[]) => {
  const roles = new Map<string, Role | null>()
  if (!ids.length) return roles
  const entries = await tx.auditLog.findMany({ where: {
    organizationId: scope.organizationId, actorType: 'agent', actorId: scope.agentId, outcome: 'success',
    action: 'executor.coding_session.started', resourceType: 'executor_coding_session', resourceId: { in: ids },
    AND: [
      { metadata: { path: ['contextId'], equals: scope.contextId } },
      { metadata: { path: ['workId'], equals: scope.workId } },
      { metadata: { path: ['taskId'], equals: scope.taskId } },
      { metadata: { path: ['executorId'], equals: scope.executorId } },
    ],
  }, select: { metadata: true, resourceId: true } })
  for (const { metadata, resourceId } of entries) {
    if (!resourceId || !metadata || typeof metadata !== 'object' || Array.isArray(metadata)) continue
    const role = metadata.role === undefined ? 'implementer' : metadata.role === 'reviewer' ? 'reviewer' : null
    roles.set(resourceId, roles.has(resourceId) && roles.get(resourceId) !== role ? null : role)
  }
  return roles
}

/** Only the bound local Computer can confirm a retained ID without its original owner stamp. */
export const localTicketSessionsInTransaction = async (tx: Prisma.TransactionClient, scope: TicketScope,
  exceptCommandId?: string) => {
  await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${scope.workId}::uuid FOR UPDATE`
  const work = await tx.agentTicketWork.findFirst({ where: { id: scope.workId, agentId: scope.agentId,
    taskId: scope.taskId, status: 'active' }, select: { agentId: true, taskId: true, policyId: true,
    sessionOrigins: true, sessionIds: true, lastObservedTurn: true, updatedAt: true } })
  if (!work) throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED, 'The ticket is no longer active.')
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
  const historicRoles = await auditedStartRoles(tx, scope, [...ids].filter(id => !origins[id] && !receipts[id]
    && (work.sessionIds.includes(id) || reports.some(row => row.sessionId === id && row.ownerKey === scope.ownerKey))))
  const live: TicketSession[] = []
  const uncertain = new Set<Role>()
  // A stamped start holds only its own role. A pre-stamp command can account for either.
  const originalStarts = {
    binding: { ticketWorkId: scope.workId, executorId: scope.executorId, codingSessionOwnerKey: scope.ownerKey,
      standingPolicyId: null, originalOwnerGeneration: null }, toolCall: { toolName: 'coding_session_start' },
    ...(exceptCommandId ? { id: { not: exceptCommandId } } : {}),
  }
  // The host must obtain a successful started receipt before executing. Fence any late receipt
  // under the command row lock before freeing the expired role, including a lost poll response.
  await tx.executorCommand.updateMany({ where: { ...originalStarts, payloadExpiresAt: { lte: new Date() },
    startedAt: null, state: { in: ['leased', 'accepted'] } }, data: { state: 'unknown_outcome' } })
  const inFlight = await tx.executorCommand.findMany({ where: { ...originalStarts, ...unresolvedLocalStartWhere },
    select: { id: true, ticketStartRole: true } })
  for (const { ticketStartRole } of inFlight) {
    if (ticketStartRole !== 'implementer') uncertain.add('reviewer')
    if (ticketStartRole !== 'reviewer') uncertain.add('implementer')
  }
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
    const role = origin ? origin.role ?? 'implementer' : historicRoles.get(id)
    if (!closing.has(id) && (withdrawn.has(id) || (hasOrigin && !retained))) continue
    if (!role) {
      // Before the journal settles, a matching signed claim accounts for this report and
      // its own role. The other role can proceed, but the unacknowledged session is not admitted.
      const claim = report?.localStartCommandId
      const pending = claim && reportsForId.length === 1 && reports.filter(row => row.localStartCommandId === claim).length === 1
        ? inFlight.find(command => command.id === claim)?.ticketStartRole : null
      if (pending) { uncertain.add(pending); continue }
      uncertain.add('implementer')
      uncertain.add('reviewer')
      continue
    }
    if (closing.has(id) || (hasOrigin && !origin)) { uncertain.add(role); continue }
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
}

/** Run under the same binding and work locks at command insertion and first delivery. */
export const assertLocalTicketStartAvailable = async (tx: Prisma.TransactionClient, bindingId: string,
  workId: string, agentId: string, role: Role, exceptCommandId?: string) => {
  const binding = await tx.executorBinding.findUniqueOrThrow({ where: { id: bindingId },
    select: { executorId: true, codingSessionOwnerKey: true, candidateHandleDigest: true,
      ticketWork: { select: { taskId: true, organizationId: true, policyId: true } } } })
  const work = binding.ticketWork
  if (!work || !binding.codingSessionOwnerKey) throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED,
    'The ticket coding session binding is no longer available.')
  const candidate = await tx.executorAvailabilityCandidate.findUniqueOrThrow({
    where: { handleDigest: binding.candidateHandleDigest }, select: { actorUserId: true } })
  const sessions = await localTicketSessionsInTransaction(tx, { agentId, workId, taskId: work.taskId,
    organizationId: work.organizationId, executorId: binding.executorId, actorUserId: candidate.actorUserId,
    ownerKey: binding.codingSessionOwnerKey, contextId: ticketWorkCodingSessionContext(work.policyId ?? workId, work.taskId),
  }, exceptCommandId)
  if (sessions.uncertain.has(role) || sessions.live.some(session => session.role === role)) {
    throw new ExecutorError(EXECUTOR_ERROR_CODES.BINDING_FENCED, unconfirmedSession(role))
  }
}
