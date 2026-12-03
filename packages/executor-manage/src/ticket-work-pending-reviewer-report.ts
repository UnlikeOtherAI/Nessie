import type { Prisma } from '@prisma/client'
import { codingSessionReportIsComplete, EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME,
  ExecutorCodingSessionSummarySchema, type ExecutorLocalMcpReport } from '@nessie/schemas'
import { ambiguousStartDigests } from './local-ticket-start-outcome.js'

// One observation for the current review, outside both the live IDs and their origins.
const PENDING_REVIEWER = 'pendingReviewerReport'
const pendingSummary = ExecutorCodingSessionSummarySchema.pick({
  localStartCommandId: true, ownerKey: true, sessionId: true, status: true, turn: true,
}).required({ localStartCommandId: true }).strip()

const pendingReviewerReportOf = (origins: Prisma.JsonValue) => {
  if (!origins || typeof origins !== 'object' || Array.isArray(origins)) return
  const entry = origins[PENDING_REVIEWER]
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return
  const { executorId, observedAt, conflicted, conflictThrough } = entry
  const summary = pendingSummary.safeParse(entry)
  if (!summary.success || typeof executorId !== 'string' || typeof observedAt !== 'string') return
  return { ...summary.data, executorId, observedAt, conflicted: conflicted === true,
    ...(typeof conflictThrough === 'string' ? { conflictThrough } : {}) }
}

export type PendingReviewerReport = NonNullable<ReturnType<typeof pendingReviewerReportOf>>

/** The signed heartbeat was assembled after the conflicting managed scan finished. */
export const isAfterReviewerConflict = (pin: PendingReviewerReport, scanStartedAt: string,
  lastHeartbeat: Date | null | undefined) => {
  const cutoff = pin.conflictThrough ? Date.parse(pin.conflictThrough) : lastHeartbeat?.getTime() ?? NaN
  return cutoff >= Date.parse(pin.observedAt) && Date.parse(scanStartedAt) > cutoff
}

/** Called only for an accepted scan under the signed Computer connection lock. */
export const rememberPendingReviewerReport = async (tx: Prisma.TransactionClient, executorId: string,
  report: ExecutorLocalMcpReport, envelopeAt: string, previousHeartbeat: Date | null | undefined) => {
  const bridge = report.find(row => row.server === EXECUTOR_CODING_SESSIONS_MCP_SERVER_NAME)
  if (!bridge?.available || !bridge.codingSessions) return
  const rows = bridge.codingSessions
  const commandIds = rows.flatMap(row => row.localStartCommandId ? [row.localStartCommandId] : [])
  const commands = await tx.executorCommand.findMany({ where: {
    ticketStartRole: 'reviewer', ticketReviewKey: { not: null }, ticketReviewGeneration: { not: null },
    startedAt: { not: null }, cancelRequestedAt: null, ticketStartSessionId: null,
    binding: { executorId, operationKey: 'mcp.call', standingPolicyId: null, originalOwnerGeneration: null, leaseId: null,
      executor: { scopeKind: 'private', organization: { externalOrgId: null } }, ticketWork: { status: 'active' } },
    AND: [{ OR: [
      { state: { in: ['started', 'unknown_outcome'] } },
      { state: 'result_acknowledged', resultDigest: { in: ambiguousStartDigests } },
    ] }],
    OR: [{ id: { in: commandIds } }, { binding: { ticketWork: {
      sessionOrigins: { path: [PENDING_REVIEWER, 'executorId'], equals: executorId },
    } } }],
  }, select: { id: true, state: true, ticketReviewKey: true, ticketReviewGeneration: true, binding: {
    select: { codingSessionOwnerKey: true, ticketWork: { select: { id: true, sessionOrigins: true } } },
  } }, orderBy: { id: 'asc' } })
  for (const command of commands) {
    const { codingSessionOwnerKey: ownerKey, ticketWork: work } = command.binding
    if (!work || !ownerKey) continue
    const saved = pendingReviewerReportOf(work.sessionOrigins)
    const prior = saved?.localStartCommandId === command.id && saved.executorId === executorId
      && saved.ownerKey === ownerKey ? saved : undefined
    if (prior && (prior.status === 'closed' || Date.parse(prior.observedAt) >= Date.parse(bridge.observedAt))) continue
    const matches = rows.filter(row => row.localStartCommandId === command.id || row.sessionId === prior?.sessionId)
    const [row] = matches
    const valid = matches.length === 1 && row?.ownerKey === ownerKey && row.origin !== 'external'
      && row.agent !== 'terminal' && (!prior || row.sessionId === prior.sessionId)
      && (!row.localStartCommandId || row.localStartCommandId === command.id)
      && rows.filter(other => other.sessionId === row.sessionId).length === 1
    const conflicted = !valid && matches.length > 0
    // After an ambiguous ACK, only advance an existing conflict here. The verified original row settles it below.
    if (command.state === 'result_acknowledged' && (!prior?.conflicted || !conflicted)) continue
    if (prior?.conflicted && !conflicted
      && !isAfterReviewerConflict(prior, bridge.observedAt, previousHeartbeat)) continue
    const session = valid ? row : prior
    if (!session || (!valid && !matches.length && !codingSessionReportIsComplete(bridge))) continue
    const next = { sessionId: session.sessionId, status: valid || matches.length ? session.status : 'closed',
      turn: session.turn, conflicted, ...(conflicted ? { conflictThrough: envelopeAt } : {}) }
    await tx.$executeRaw`UPDATE agent_ticket_work SET session_origins = session_origins || ${JSON.stringify({
      [PENDING_REVIEWER]: {
        ...next, executorId, ownerKey, localStartCommandId: command.id, observedAt: bridge.observedAt,
      },
    })}::jsonb WHERE id = ${work.id}::uuid AND status = 'active'
      AND delivery_receipt->>'reviewKey' = ${command.ticketReviewKey}
      AND delivery_receipt->>'generation' = ${command.ticketReviewGeneration}
      AND delivery_receipt->>'reviewSessionId' IS NULL`
  }
}

/** Read the pin under the work lock before reconciling a receipt or report. */
export const readPendingReviewerReport = async (tx: Prisma.TransactionClient, workId: string, executorId: string,
  commandId: string, ownerKey: string | null) => {
  await tx.$queryRaw`SELECT id FROM agent_ticket_work WHERE id = ${workId}::uuid FOR NO KEY UPDATE`
  const work = await tx.agentTicketWork.findUnique({ where: { id: workId }, select: { sessionOrigins: true } })
  const row = work && pendingReviewerReportOf(work.sessionOrigins)
  if (!row || row.localStartCommandId !== commandId
    || row.executorId !== executorId || row.ownerKey !== ownerKey) return
  return row
}

/** An ambiguous ACK keeps the pin until the original session is settled. */
export const clearPendingReviewerReport = (tx: Prisma.TransactionClient, workId: string, commandId: string) =>
  tx.$executeRaw`UPDATE agent_ticket_work SET session_origins = session_origins - ${PENDING_REVIEWER}::text
    WHERE id = ${workId}::uuid AND session_origins->${PENDING_REVIEWER}::text->>'localStartCommandId' = ${commandId}`
