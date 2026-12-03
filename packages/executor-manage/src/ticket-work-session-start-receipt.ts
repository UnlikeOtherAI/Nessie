import type { Prisma } from '@prisma/client'
import { executorCodingSessionOwnerKey, reportedExecutorCodingSessions } from '@nessie/db'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { parseCodingBridgeDocument } from './executor-coding-bridge-answer.js'
import { ExecutorError } from './executor-errors.js'
import { isLocalTicketAgent, localTicketCodingOwner } from './executor-local-ticket-coding.js'
import { recordTicketWorkSessionStart } from './ticket-work-session-start.js'
import { retainAdoptedTicketSessionSighting, wakeAdoptedTicketSession } from './ticket-work-session-intake.js'
import type { PendingReviewerReport } from './ticket-work-pending-reviewer-report.js'

const record = (value: unknown): value is Record<string, unknown> =>
  Boolean(value && typeof value === 'object' && !Array.isArray(value))

/** A dispatched local start can outlive its waiting run. Use the sealed command's namespace for cleanup. */
export const reconcileLocalTicketStartReceipt = async (tx: Prisma.TransactionClient, input: {
  executorId: string; workId: string; ownerKey: string | null; server: string | null
  payload: Record<string, unknown>; result: Record<string, unknown>
  acknowledgedCommandId?: string
  pendingReview?: PendingReviewerReport
  reportedClosed?: boolean; reviewKey: string | null; reviewGeneration: string | null
  bindingId: string; runId: string; actor: Prisma.JsonValue; cancelled: boolean; role: 'implementer' | 'reviewer' | null
}) => {
  const { args, owner } = input.payload
  if (!record(args) || !input.server || args.server !== input.server || args.tool !== 'session_start'
    || !record(owner) || typeof owner.agentId !== 'string' || typeof owner.actorUserId !== 'string'
    || typeof owner.contextId !== 'string' || !owner.contextId) return
  const namespace = { actorUserId: owner.actorUserId, agentId: owner.agentId, contextId: owner.contextId }
  if (executorCodingSessionOwnerKey(input.executorId, namespace) !== input.ownerKey) return
  const answer = parseCodingBridgeDocument(input.result)
  if (answer.kind !== 'answer') return
  const { body } = answer
  if (typeof body.sessionId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(body.sessionId)) return
  const pending = input.pendingReview?.sessionId === body.sessionId ? input.pendingReview : undefined
  // An unstamped command can only record cleanup provenance. For a new dispatch, recheck the original
  // binding under the Computer lock before taking the work lock, as grant withdrawal does.
  let source: 'receipt' | 'dispatch' | 'withdrawn' = 'receipt'
  if (input.role) {
    source = 'withdrawn'
    const actor = AuthorizedActionContextSchema.safeParse(input.actor)
    if (!input.cancelled && actor.success && isLocalTicketAgent(actor.data)
      && actor.data.actionContext.ticketWorkId === input.workId && actor.data.actor.actorId === namespace.agentId) {
      try {
        const access = await localTicketCodingOwner(tx, actor.data, input)
        if (executorCodingSessionOwnerKey(input.executorId, access.owner) === input.ownerKey) source = 'dispatch'
      } catch (error) {
        if (!(error instanceof ExecutorError)) throw error
      }
    }
  }
  if (source === 'dispatch' && input.role === 'reviewer' && input.reviewKey && input.reviewGeneration) {
    const current = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM agent_ticket_work
      WHERE id = ${input.workId}::uuid AND status = 'active'
        AND delivery_receipt->>'reviewKey' = ${input.reviewKey}
        AND delivery_receipt->>'generation' = ${input.reviewGeneration}
        AND delivery_receipt->>'reviewSessionId' IS NULL FOR NO KEY UPDATE`
    if (!current.length || input.pendingReview?.conflicted || (input.pendingReview && !pending)) source = 'withdrawn'
  }
  const live = await recordTicketWorkSessionStart(tx, {
    ...namespace, ...(input.role === 'reviewer' ? { role: input.role } : {}),
    executorId: input.executorId, sessionId: body.sessionId, workId: input.workId,
    ...(typeof body.totalCostUsd === 'number' ? { totalCostUsd: body.totalCostUsd } : {}),
  }, source === 'dispatch' && (input.reportedClosed || pending?.status === 'closed') ? 'closed' : source)
  if (live && source === 'dispatch' && input.role === 'reviewer' && input.reviewKey && input.reviewGeneration) {
    const linked = await tx.$executeRaw`UPDATE agent_ticket_work SET delivery_receipt =
      jsonb_set(delivery_receipt, '{reviewSessionId}', to_jsonb(${body.sessionId}::text))
      WHERE id = ${input.workId}::uuid AND status = 'active'
        AND delivery_receipt->>'reviewKey' = ${input.reviewKey}
        AND delivery_receipt->>'generation' = ${input.reviewGeneration}
        AND delivery_receipt->>'reviewSessionId' IS NULL`
    if (linked && pending) await retainAdoptedTicketSessionSighting(tx, input.workId, pending)
    if (linked && input.acknowledgedCommandId) {
      // The signed heartbeat may already contain the turn that this receipt first links to the review.
      const machine = await tx.executor.findUniqueOrThrow({
        where: { id: input.executorId }, select: { localMcp: true },
      })
      const matches = reportedExecutorCodingSessions(machine.localMcp).filter(row => row.sessionId === body.sessionId)
      const [session] = matches
      const current = matches.length === 1 && session && session.ownerKey === input.ownerKey && session.origin !== 'external'
        && session.agent !== 'terminal'
        && (!session.localStartCommandId || session.localStartCommandId === input.acknowledgedCommandId)
        && (!pending || (session.status === pending.status && session.turn === pending.turn)) ? session : undefined
      const observation = current ?? pending
      if (observation) {
        const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: input.workId },
          select: { id: true, organizationId: true, lastObservedTurn: true } })
        await wakeAdoptedTicketSession(tx, work, observation)
      }
    }
  }
  return namespace
}
