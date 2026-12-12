import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import {
  EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME, executorCodingSessionOwnerKeyInput, ExecutorLocalMcpReportSchema,
  ticketWorkCodingSessionContext, TicketWorkSessionOriginSchema,
  type ExecutorCodingSessionSummary, type TicketWorkSessionOrigin,
} from '@nessie/schemas'
import { readGrantedTicketQuestionReport, TICKET_QUESTION_REPORT_STALE } from './ticket-question-machine-report.js'

/**
 * Who an `mcp.call` to the bridge acts for: `ExecutorMcpCallOwnerSchema`,
 * unbranded. `contextId` names one ticket's work under a standing policy; a
 * launch and a lease have none, and their key is the three ids alone.
 */
export type ExecutorCodingSessionOwner = { actorUserId: string; agentId: string; contextId?: string }

/**
 * The key the bridge isolates an owner's sessions by: `sha256:` + hex SHA-256
 * of the owner-key text, exactly as the daemon derives `_meta['nessie/owner']`,
 * so a close request names the owner the daemon stamped.
 */
export const executorCodingSessionOwnerKey = (executorId: string, owner: ExecutorCodingSessionOwner): string =>
  `sha256:${createHash('sha256').update(executorCodingSessionOwnerKeyInput(executorId, owner)).digest('hex')}`

/** Durable session provenance, not an authorization grant. Legacy policy
 * references remain readable solely to close and account for existing sessions.
 */
export const ticketWorkSessionOwner = async (
  tx: Pick<Prisma.TransactionClient, 'executorStandingPolicy'>,
  origin: TicketWorkSessionOrigin | undefined,
  work: { agentId: string; policyId: string | null; taskId: string },
): Promise<{ actorUserId: string; agentId: string; contextId: string } | null> => {
  if (origin?.actorUserId && origin.contextId) {
    return { actorUserId: origin.actorUserId, agentId: work.agentId, contextId: origin.contextId }
  }
  const policyId = origin?.policyId ?? work.policyId
  if (!policyId) return null
  const policy = await tx.executorStandingPolicy.findUnique({
    where: { id: policyId }, select: { authorUserId: true },
  })
  return policy ? { actorUserId: policy.authorUserId, agentId: work.agentId,
    contextId: ticketWorkCodingSessionContext(policyId, work.taskId) } : null
}

/**
 * The sessions the machine's stored local-MCP report lists for its bridge,
 * or none when it lists none, has not asked the bridge, or cannot be read.
 */
export const reportedExecutorCodingSessions = (stored: unknown): ExecutorCodingSessionSummary[] => {
  const report = ExecutorLocalMcpReportSchema.safeParse(stored)
  if (!report.success) return []
  return report.data.find((status) => status.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)?.codingSessions ?? []
}

/** A question seen by the ticket's own wait is already known to its running agent. */
export const observedQuestionKey = (sessionId: string, questionId: string) => `question:${sessionId}:${questionId}`

export type TicketQuestionWork = {
  agentId: string; executorId: string | null; lastObservedTurn: Prisma.JsonValue; organizationId: string;
  policyId: string | null; sessionIds: string[]; sessionOrigins: Prisma.JsonValue; status: string; taskId: string
}

export const TICKET_QUESTION_AWAITING_REPORT = 'question_report_unavailable'

/** Recheck the original question on its recorded machine when delivering a wake. */
export const ticketQuestionState = async (
  tx: Prisma.TransactionClient, work: TicketQuestionWork,
  question: { questionId?: string; sessionId: string; turn: number },
): Promise<'pending' | 'gone' | 'unavailable'> => {
  const { questionId, sessionId, turn } = question
  if (!questionId || work.status !== 'active' || !work.sessionIds.includes(sessionId)) return 'gone'
  const observed = work.lastObservedTurn
  if (observed && typeof observed === 'object' && !Array.isArray(observed)) {
    const ended = observed[sessionId]
    if ((typeof ended === 'number' && ended >= turn) || observed[observedQuestionKey(sessionId, questionId)] === turn) return 'gone'
  }
  const origins = work.sessionOrigins
  const entry = origins && typeof origins === 'object' && !Array.isArray(origins) ? origins[sessionId] : undefined
  const parsedOrigin = TicketWorkSessionOriginSchema.safeParse(entry)
  if (entry !== undefined && !parsedOrigin.success) return 'gone'
  const origin = parsedOrigin.data
  const machineId = origin?.executorId ?? work.executorId
  if (!machineId) return 'gone'
  const owner = await ticketWorkSessionOwner(tx, origin, work)
  if (!owner) return 'gone'
  // A report cannot be replaced between this decision and the wake's commit. A concurrent
  // machine writer owns its own locks first; let the job or drain retry instead of inverting them.
  await tx.$queryRaw`SELECT id FROM executors WHERE id = ${machineId}::uuid FOR SHARE NOWAIT`
  const report = await readGrantedTicketQuestionReport(tx, {
    machineId, agentId: work.agentId, ownerUserId: owner.actorUserId,
    organizationId: work.organizationId, taskId: work.taskId,
  })
  if (report === TICKET_QUESTION_REPORT_STALE) return 'unavailable'
  const ownerKey = executorCodingSessionOwnerKey(machineId, owner)
  return reportedExecutorCodingSessions(report).some(row => row.sessionId === sessionId && row.ownerKey === ownerKey
    && row.status === 'working' && row.turn === turn && row.ticketQuestionId === questionId) ? 'pending' : 'gone'
}
