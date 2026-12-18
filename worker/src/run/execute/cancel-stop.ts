import { DEFAULT_CACHE_READ_WEIGHT, meterSpend } from '../loop-budget.js'
import { stopReturningRun } from '../delegation/stop-return.js'
import { hasInvestigation } from './investigation-receipts.js'
import { PersonalInferenceRunSnapshotSchema } from '@nessie/schemas'
import type { AgentRunNotice } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { parseAgentId, parseRunId, type RunExecuteJobPayload } from '@nessie/schemas'
import type { InvocationRecord } from '@nessie/runtime'
import { persistInvocationLedgerEvents } from '../inference.js'
import { markDelegationStepFinished, markRunPlanFinished } from '../plans.js'
import { maybeContinueParentWorkflow } from './parent-workflow.js'
import {
  applyRunReplyBookkeeping,
  beforeExecutorClaim,
  claimRunForExecution,
  commitRunExit,
  RunFencedError,
} from './lifecycle.js'
import { cancelRunBeforeExecution } from './run-job-admission.js'
import { publishMessageCreated } from './realtime.js'
import { finishAgentActivity, publishAfterCommit, publishTerminalStatus } from './terminal-publication.js'
import { drainPendingThreadMessagesBestEffort } from '../thread-serialization.js'
import type { ExecutionDependencies, RunContext, RunPlanContext } from './types.js'
import type { BudgetStopStats } from './budget-stop.js'
import { createAgentMessage } from './agent-message.js'
import { enqueueInteractiveReplyPush } from './reply-push.js'
import { recordTicketWorkRunSpend } from './ticket-work-setup.js'

// A run that ends because a human requested cancellation through
// `POST /api/v1/agents/runs/:id/cancel`. The cooperative flag on the Run row is polled by
// the agentic loop between iterations and tool-call batches; when it exits, this
// module gives the run a stable, user-facing outcome — mirroring the budget-stop
// framing. Ordinary replies can include partial text. A research return
// can only leave a fixed notice after rechecking the requester.

// Human-readable notice appended to (or standing in for) the run's reply so the
// user always sees why the run stopped. `hadPartialText` switches between "the
// answer above is incomplete" and "no answer was produced" framing, matching
// `buildBudgetStopNotice`.
export const buildCancelStopNotice = (hadPartialText: boolean): AgentRunNotice => ({
  version: 1, key: 'cancelled', partial: hadPartialText,
})

// Structured, queryable record of the cancellation on the run's task, mirroring
// the `run.budget_exhausted` event (the Run row has no metadata column). Carries
// who requested the cancel and when so the audit trail is complete.
export const recordCancelStopEvent = async (
  prisma: PrismaClient,
  taskId: string,
  input: {
    cancelledByUserId: string | null
    cancelRequestedAt: Date | null
    hadPartialText: boolean
    stats: BudgetStopStats
  },
): Promise<void> => {
  await prisma.taskEvent.create({
    data: {
      eventType: 'run.cancelled',
      payload: {
        cancelRequestedAt: input.cancelRequestedAt?.toISOString() ?? null,
        cancelledByUserId: input.cancelledByUserId,
        costCents: input.stats.totalCostCents,
        hadPartialText: input.hadPartialText,
        iterations: input.stats.iterations,
        tokensUsed: input.stats.totalTokensUsed,
        toolCallsUsed: input.stats.toolCallsUsed,
        wallclockMs: input.stats.wallclockMs,
      },
      taskId,
    },
  })
}

type CancelledTurn = {
  invocations: InvocationRecord[]
  responseText: string
  hadPartialText: boolean
  notice: AgentRunNotice
  silent?: boolean
  streamStarted?: boolean
  stats?: BudgetStopStats
}

/** Only the winner writes the Stop event, partial answer and follow-ups. */
export const finalizeCancelledRun = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  planContext: RunPlanContext | null, input: CancelledTurn,
): Promise<void> => {
  if (!await stopReturningRun(deps, context, 'cancelled')) {
    await context.assertInvestigationCurrent?.()
    const won = await commitRunExit(deps.prisma, {
      runId: context.run.id, taskId: context.task.id, kind: 'stop',
    }, deps.realtimeTransport)
    if (!won) throw new RunFencedError(context.run.id)
  }
  await finishCancelledRun(deps, payload, context, planContext, input)
}

const finishCancelledRun = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext,
  planContext: RunPlanContext | null, input: CancelledTurn,
): Promise<void> => {
  if (input.stats) {
    const cancelState = await deps.prisma.run.findUniqueOrThrow({
      where: { id: context.run.id },
      select: { cancelRequestedAt: true, cancelRequestedByUserId: true },
    })
    await recordCancelStopEvent(deps.prisma, context.task.id, {
      cancelRequestedAt: cancelState.cancelRequestedAt, cancelledByUserId: cancelState.cancelRequestedByUserId,
      hadPartialText: input.hadPartialText, stats: input.stats,
    })
  }
  // A ledger failure is reported by the writer. Finish the committed Stop
  // before propagating it so partial text and the stream close still arrive.
  let ledgerFailure: unknown
  await persistInvocationLedgerEvents(deps.prisma, {
    actorContext: payload.actorContext,
    agentId: context.agent.id,
    invocations: input.invocations,
    runId: context.run.id,
  }).catch((error: unknown) => { ledgerFailure = error })
  await recordTicketWorkRunSpend(deps.prisma, { actorContext: payload.actorContext, runId: context.run.id })

  let replyPushMessage: { content: string; contentVisibility: 'generic'; id: string } | undefined
  if (!context.conversationReturn && !input.silent) {
    const terminalContent = input.hadPartialText
      ? input.responseText
      : input.notice.key

    // Partial text is drawn from the same context the completed reply would have
    // used, so cancellation stamps exactly like completion.
    const message = await createAgentMessage(deps.prisma, context, {
      agentId: context.agent.id,
      content: terminalContent,
      metadata: { runStop: { notice: input.notice } },
      role: 'assistant',
      threadId: context.run.threadId,
      ...(context.replyRootMessageId
        ? { rootMessageId: context.replyRootMessageId }
        : {}),
    })

    const reply = await applyRunReplyBookkeeping(deps.prisma, context, message.createdAt)

    // Partial text is drawn from the same context the completed reply would have
    // used, so cancellation publishes exactly like completion: a restricted
    // partial answer closes the stream without its content, and the WS event
    // carries no preview. Neither wire can be filtered per viewer.
    const restricted = hasInvestigation(context) || message.basis.length > 0

    await publishAfterCommit(context.run.id, () => deps.realtimeTransport.publishSse(context.run.threadId, 'stream.done', {
      agentId: parseAgentId(context.agent.id),
      content: restricted ? '' : terminalContent,
      ...(restricted ? {} : { metadata: { runStop: { notice: input.notice } } }),
      createdAt: message.createdAt.toISOString(),
      messageId: message.id,
      runId: parseRunId(context.run.id),
      ...(restricted ? { restricted: true } : {}),
    }))
    await publishAfterCommit(context.run.id, () => publishMessageCreated(deps.realtimeTransport, context, {
      content: input.hadPartialText ? terminalContent : '',
      messageId: message.id,
      role: 'assistant',
      ...(restricted ? { restricted: true } : {}),
      ...(reply ? { reply } : {}),
    }))
    replyPushMessage = {
      content: '',
      contentVisibility: 'generic' as const,
      id: message.id,
    }
  }
  if (planContext) {
    await markRunPlanFinished(deps.prisma, {
      artifacts: { cancelled: true },
      planId: planContext.planId,
      rootStepId: planContext.rootStepId,
      success: false,
      summary: 'Run cancelled by user',
    })
  }
  await markDelegationStepFinished(deps.prisma, {
    artifacts: {
      cancelled: true,
      runId: context.run.id,
      taskId: context.task.id,
    },
    planId: payload.parentPlanId,
    planStepId: payload.parentPlanStepId,
    success: false,
    summary: 'Run cancelled by user',
  })
  await maybeContinueParentWorkflow(deps, payload, {
    output: {
      cancelled: true,
      runId: context.run.id,
      taskId: context.task.id,
    },
    success: false,
    summary: 'Run cancelled by user',
  })
  await publishTerminalStatus(deps, context, 'cancelled', Boolean(
    !context.conversationReturn && input.silent && (input.streamStarted || context.recoverFromToken !== undefined),
  ))
  await finishAgentActivity(deps, context, 'idle')
  // A cancelled run still releases the (agent, thread) slot: pended messages
  // are delivered as one batched follow-up run (see thread-serialization.ts).
  await drainPendingThreadMessagesBestEffort(deps.prisma, {
    agentId: context.agent.id,
    ...(context.run.principalUserId ? { principalUserId: context.run.principalUserId } : {}),
    threadId: context.run.threadId,
  })
  if (replyPushMessage) await enqueueInteractiveReplyPush(deps, payload, context, replyPushMessage)
  if (ledgerFailure) throw ledgerFailure
}

// The whole cancel outcome, from the loop's `cancelled` exit to a terminalized
// run: build the notice, read who asked and when, record the queryable event,
// then finalize. The caller only decides *whether* the run was cancelled.
export const handleCancelStop = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  planContext: RunPlanContext | null,
  loopResult: {
    invocations: InvocationRecord[]
    iterations: number
    toolCallsUsed: number
    totalCostCents: number
    totalTokensUsed: number
    wallclockMs: number
  },
  responseText: string,
): Promise<void> => {
  const hadPartialText = responseText.trim().length > 0
  await finalizeCancelledRun(deps, payload, context, planContext, {
    hadPartialText,
    invocations: loopResult.invocations,
    stats: loopResult,
    notice: buildCancelStopNotice(hadPartialText),
    responseText,
  })
}

const emptyTurn = { iterations: 0, toolCallsUsed: 0, totalCostCents: 0, totalTokensUsed: 0, wallclockMs: 0 }

export type FailedTurn = {
  planContext: RunPlanContext | null
  streamStarted: boolean
  invocations?: InvocationRecord[]
  stopStats?: BudgetStopStats
}

/** Stop won the run lock. Keep the failed attempt's spend and close its plan.
 * Losing access suppresses the notice, never the already committed cleanup. */
export const finishStopDuringFailure = async (
  deps: ExecutionDependencies, payload: RunExecuteJobPayload, context: RunContext, announce: boolean,
  turn?: FailedTurn,
) => {
  let silent = !announce || Boolean(context.conversationReturn)
  if (!silent && context.assertInvestigationCurrent) {
    try { await context.assertInvestigationCurrent() } catch { silent = true }
  }
  const invocations = turn?.invocations ?? []
  const stats = turn?.stopStats ?? { ...emptyTurn, ...meterSpend(invocations, DEFAULT_CACHE_READ_WEIGHT) }
  return finishCancelledRun(deps, payload, context, turn?.planContext ?? null, {
    invocations, hadPartialText: false, responseText: '', notice: buildCancelStopNotice(false),
    stats, silent, streamStarted: turn?.streamStarted ?? false,
  })
}

/**
 * A claim found the run's Stop requested (`claimRunForExecution` refused it
 * with `cancel_requested`), so the run must end without executing. Until the
 * terminal primitive's call sites land (docs/plans/2026-10-12-run-liveness-and-ownership.md,
 * D0 and D2: `transitionRunTerminal` under the `no_live_executor` guard, its
 * notice posted by the `run.terminal.followup` handler), it ends the way the
 * loop's own Stop would have ended it at its first boundary: claimed for the
 * cancellation alone — fenced, so only one claimant writes it — then finalized
 * by `handleCancelStop` with nothing run. Returns false when another execution
 * holds or ended the run first; nothing is written then.
 */
export const cancelRunAtClaim = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
): Promise<boolean> => {
  // An external email turn can lose admission after taking the claim. A second
  // claim would refuse our own live heartbeat, or take someone else's stale one.
  if (!beforeExecutorClaim(context.run.id)) {
    return Boolean(await cancelRunBeforeExecution(deps, context, { claimedUnstarted: true }, true))
  }
  const claim = await claimRunForExecution(deps.prisma, context.run.id, { cancelRequested: 'admit',
    personalInferenceSnapshot: context.run.personalInferenceSnapshot
      ? PersonalInferenceRunSnapshotSchema.parse(context.run.personalInferenceSnapshot) : null,
  })
  if (!claim.claimed) return false
  await handleCancelStop(deps, payload, context, null, { ...emptyTurn, invocations: [] }, '')
  return true
}
