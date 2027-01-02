import { checkFirstTicketStart, prepareFirstTicketStart } from './ticket-start-claim.js'
import { persistRunSubscriptionBinding, type RunSubscriptionBinding } from './subscription-binding.js'
import { prepareNestedEventPublishers } from './nested-event-publishers.js'
import { randomUUID } from 'node:crypto'
import { claimRunExecution, type RunExecutionClaimOptions } from '@nessie/db'
import { QueueRetryAfterError } from '@nessie/runtime'
import { Prisma } from '@prisma/client'
import { claimRunForExecution, registerExecutorFence, type RunClaim } from './lifecycle.js'
import { publishTerminalStatus } from './terminal-publication.js'
import { cleanupTerminalRun } from './terminal-cleanup.js'
import { revalidateClaimedTicketQuestions } from './ticket-question-kickoff.js'
import type { ExecutionDependencies, RunContext } from './types.js'

// No token exists when a report writer holds its lock: nack this job without handing back a claim.
export class TicketQuestionClaimBusy extends QueueRetryAfterError {}

export const finishWithdrawnQuestionRun = async (deps: ExecutionDependencies, context: RunContext) => {
  await cleanupTerminalRun(deps.prisma, context.run.id, deps.realtimeTransport, { mode: 'best-effort' })
  await publishTerminalStatus(deps, context, 'cancelled')
}

/** Keep the report and thread locks until the executor has actually taken the run. */
export const claimRunJobExecution = async (
  deps: ExecutionDependencies, context: RunContext, messageId: string, options: RunExecutionClaimOptions = {},
  subscription?: RunSubscriptionBinding | null,
): Promise<{ claim: RunClaim | null; kickoff?: { content: string; metadata: Prisma.JsonValue } }> => {
  const runId = context.run.id
  const workId = context.ticketQuestionWorkId
  const publishers = await prepareNestedEventPublishers(deps, runId)
  const ticketId = context.run.ticketWorkId
  if (!workId && !ticketId && !subscription) {
    return { claim: await claimRunForExecution(deps.prisma, runId, options, publishers) }
  }

  const start = ticketId && await prepareFirstTicketStart(deps, ticketId)
  const token = randomUUID()
  const result = await deps.prisma.$transaction(async tx => {
    const approval = start && await checkFirstTicketStart(tx, start)
    const checked = workId && await revalidateClaimedTicketQuestions(tx, {
      agentId: context.agent.id, threadId: context.run.threadId, messageId, runId, workId,
    })
    if (checked === 'cancelled') return null
    await publishers?.(tx)
    const claim = await claimRunExecution(tx, runId, token, options)
    if (claim.claimed && subscription) await persistRunSubscriptionBinding(tx, { runId, binding: subscription })
    if (!claim.claimed || claim.priorStatus !== 'pending') return { claim }
    if (approval) await tx.agentTicketWork.update({ where: { id: approval },
      data: { pendingStartApproval: Prisma.DbNull } })
    if (!workId) return { claim }
    // Another admitting worker may already have withdrawn a folded event.
    // Read the exact trigger and delivery this claim takes, even if this check withdrew nothing.
    const run = await tx.run.findUniqueOrThrow({
      where: { id: runId },
        select: { triggerDeliveryId: true, triggerMessage: { select: { content: true, metadata: true } } },
    })
    return { claim, run }
  }).catch((error: unknown) => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2034'
      || (error.code === 'P2010' && ['55P03', '40P01', '40001'].includes(String(error.meta?.code))))) {
      throw new TicketQuestionClaimBusy('The coding session report is being updated.', 1_000, { cause: error })
    }
    throw error
  })
  if (!result) {
    await finishWithdrawnQuestionRun(deps, context)
    return { claim: null }
  }
  const { claim, run } = result
  if (!claim.claimed) return { claim: { ...claim, token: null } }
  registerExecutorFence(runId, token, claim.priorStatus)
  if (run) context.run.triggerDeliveryId = run.triggerDeliveryId
  return { claim: { claimed: true, priorStatus: claim.priorStatus, token,
    ...(claim.retrySetup ? { retrySetup: true } : {}) },
    ...(run?.triggerMessage ? { kickoff: run.triggerMessage } : {}) }
}
