import type { PrismaClient } from '@prisma/client'
import { ticketWorkSessionOriginsOf, ticketWriterFence } from '@nessie/executor-manage'
import type { TicketWorkCodingScope } from './ticket-work-coding-scope.js'

/** Resolve the original daemon idempotency key, never the current title or the latest command.
 * A start can be in flight, or acknowledged after the run that sent it disappeared. */
export async function nativeTicketReceipt(db: PrismaClient, scope: TicketWorkCodingScope) {
  const [claim] = await db.$queryRaw<Array<{
    id: string; source: string; current: boolean; role: string;
    requestKey: string; digest: string; sessionId: string | null
  }>>`
    SELECT w.id, w.source, w.intent->>'role' AS role, w.request_key AS "requestKey",
      w.intent->>'digest' AS digest, w.session_id AS "sessionId",
      (w.work_id = ${scope.workId}::uuid AND w.machine_id = ${scope.executorId}::uuid AND w.withdrawn_at IS NULL
        AND w.agent_id = ${scope.agentId}::uuid AND w.assignment_revision = t.assignment_revision
        AND w.generation = t.start_generation AND w.project_id = t.project_id) AS current
    FROM dev_ticket_writers w JOIN tasks t ON t.id = w.task_id
    WHERE w.task_id = ${scope.taskId}::uuid AND w.organization_id = ${scope.organizationId}::uuid
      AND w.released_at IS NULL`
  if (!claim) return null
  if (!claim.current || claim.source !== 'native') return { kind: 'blocked' as const }
  const command = await db.executorCommand.findUnique({ where: { toolCallId: claim.requestKey },
    select: { id: true, argumentDigest: true, state: true, cancelRequestedAt: true,
      binding: { select: { ticketWorkId: true, executorId: true } } } })
  if (!command || command.id !== claim.id || command.argumentDigest !== claim.digest || command.cancelRequestedAt
    || command.binding.ticketWorkId !== scope.workId || command.binding.executorId !== scope.executorId
    || !await ticketWriterFence(db, scope.workId)) return { kind: 'blocked' as const }
  return { kind: 'native' as const, role: claim.role === 'reviewer' ? 'reviewer' as const : 'implementer' as const,
    requestKey: claim.requestKey, state: command.state,
    sessionId: command.state === 'result_acknowledged' ? claim.sessionId : null }
}

export async function isTicketReviewer(db: PrismaClient, scope: TicketWorkCodingScope, sessionId: string) {
  const work = await db.agentTicketWork.findFirst({ where: { id: scope.workId, agentId: scope.agentId,
    taskId: scope.taskId, organizationId: scope.organizationId }, select: { sessionOrigins: true } })
  const origin = ticketWorkSessionOriginsOf(work?.sessionOrigins)[sessionId]
  return origin?.role === 'reviewer' && origin.executorId === scope.executorId
}
