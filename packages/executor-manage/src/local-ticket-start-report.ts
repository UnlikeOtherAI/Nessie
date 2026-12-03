import type { Prisma } from '@prisma/client'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { decryptExecutorCommandJson } from './executor-command-codec.js'
import { reviewedCodingSessionsServer } from './executor-coding-session-owner.js'
import { ambiguousStartDigests } from './local-ticket-start-outcome.js'
import type { ExecutorCodingSessionSummary } from '@nessie/schemas'
import { ticketWorkSessionOriginsOf } from './ticket-work-session-origins.js'
import { wakeAdoptedTicketSession } from './ticket-work-session-intake.js'
import { reconcileLocalTicketStartReceipt } from './ticket-work-session-start-receipt.js'
import { clearPendingReviewerReport, isAfterReviewerConflict, readPendingReviewerReport,
  type PendingReviewerReport } from './ticket-work-pending-reviewer-report.js'

type StartEvidence = Pick<ExecutorCodingSessionSummary, 'sessionId' | 'ownerKey' | 'status' | 'turn'
  | 'localStartCommandId' | 'origin' | 'totalCostUsd' | 'ticketQuestionId' | 'reason'>

/** A signed positive report can settle an ambiguous journal receipt. Neither omission nor a title proves the launch. */
export const reconcileReportedTicketStarts = async (tx: Prisma.TransactionClient, encryption: EncryptionKeyRingInput,
  executorId: string, evidence: readonly (StartEvidence & { agent?: ExecutorCodingSessionSummary['agent'] })[],
  source: { commandId: string; pendingReview?: PendingReviewerReport }
    | { observedAt?: string; scanStartedAt?: string; previousHeartbeat?: Date | null }) => {
  const onlyCommand = 'commandId' in source ? source.commandId : undefined
  const observedAt = 'observedAt' in source ? source.observedAt : undefined
  const rows = evidence.filter(row => row.localStartCommandId
    && (!onlyCommand || row.localStartCommandId === onlyCommand) && row.origin !== 'external' && row.agent !== 'terminal')
  if (!rows.length) return
  const commands = await tx.executorCommand.findMany({ where: {
    id: { in: rows.map(row => row.localStartCommandId!) }, state: 'result_acknowledged', startedAt: { not: null },
    resultDigest: { in: ambiguousStartDigests }, ticketStartSessionId: null, ticketStartRole: { not: null },
    binding: { executorId, operationKey: 'mcp.call', ticketWorkId: { not: null }, originalOwnerGeneration: null,
      standingPolicyId: null, executor: { organization: { externalOrgId: null } } },
  }, include: { binding: { include: { capabilityRevision: true } } }, orderBy: { id: 'asc' } })
  for (const command of commands) {
    const { binding } = command
    const matches = rows.filter(row => row.localStartCommandId === command.id)
    const [row] = matches
    if (!row || matches.length !== 1 || evidence.some(other => other !== row && other.sessionId === row.sessionId)
      || row.ownerKey !== binding.codingSessionOwnerKey || !binding.ticketWorkId
      || !command.deliveryPayloadCiphertext) continue
    const hasReview = command.ticketStartRole === 'reviewer' && command.ticketReviewKey
    const pinned = 'commandId' in source ? source.pendingReview : hasReview
      ? await readPendingReviewerReport(tx, binding.ticketWorkId, executorId, command.id, row.ownerKey) : undefined
    if (pinned && pinned.sessionId !== row.sessionId) continue
    if (pinned?.conflicted) {
      if ('commandId' in source || !source.scanStartedAt) continue
      // Pins written before the cutoff was stored can use the last signed heartbeat as a conservative upper bound.
      const lastHeartbeat = pinned.conflictThrough || source.previousHeartbeat !== undefined ? source.previousHeartbeat
        : (await tx.executor.findUnique({ where: { id: executorId }, select: { localMcpObservedAt: true } }))
          ?.localMcpObservedAt
      if (!isAfterReviewerConflict(pinned, source.scanStartedAt, lastHeartbeat)) continue
    }
    const freshAt = pinned && observedAt && Date.parse(observedAt) > Date.parse(pinned.observedAt)
      ? observedAt : undefined
    const pendingReview = pinned && freshAt && pinned.status !== 'closed'
      ? { ...pinned, observedAt: freshAt, status: row.status, turn: row.turn, conflicted: false } : pinned
    const assigned = await tx.executorCommand.findFirst({ where: { binding: { executorId },
      ticketStartSessionId: row.sessionId }, select: { id: true } })
    if (assigned) continue
    const owner = await reconcileLocalTicketStartReceipt(tx, {
      executorId, workId: binding.ticketWorkId, ownerKey: row.ownerKey, bindingId: binding.id, runId: binding.runId,
      role: command.ticketStartRole, reviewKey: command.ticketReviewKey,
      reviewGeneration: command.ticketReviewGeneration,
      actor: command.humanAuthority, cancelled: command.cancelRequestedAt !== null, reportedClosed: row.status === 'closed',
      pendingReview,
      server: reviewedCodingSessionsServer(binding.capabilityRevision.descriptor),
      payload: decryptExecutorCommandJson(encryption, command.deliveryPayloadCiphertext),
      result: { success: true, content: [{ type: 'text', text: JSON.stringify({
        sessionId: row.sessionId, totalCostUsd: row.totalCostUsd,
      }) }] },
    })
    const work = await tx.agentTicketWork.findUnique({
      where: { id: binding.ticketWorkId },
      select: { id: true, lastObservedTurn: true, organizationId: true,
        sessionIds: true, sessionOrigins: true, status: true },
    })
    const origin = ticketWorkSessionOriginsOf(work?.sessionOrigins)[row.sessionId]
    if (owner && origin?.executorId === executorId && origin.actorUserId === owner.actorUserId
      && origin.contextId === owner.contextId && (origin.role ?? 'implementer') === command.ticketStartRole) {
      await tx.executorCommand.update({ where: { id: command.id }, data: { ticketStartSessionId: row.sessionId } })
      if (pinned) await clearPendingReviewerReport(tx, binding.ticketWorkId, command.id)
      if (work?.status === 'active' && work.sessionIds.includes(row.sessionId)) {
        await wakeAdoptedTicketSession(tx, work, row)
      }
    }
  }
}
