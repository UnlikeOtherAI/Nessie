import { revalidateInvestigation } from './investigation-receipts.js'
import {
  isArrivalWatchWake, judgeMailAutomationOutcome, restoreMailAutomationDeliveryState,
} from './mail-automation-outcome.js'
import type { DeepWaterHandoffRunLocator, InvocationRecord } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { LoopResult } from '../agentic-loop.js'
import { persistInvocationLedgerEvents } from '../inference.js'
import { classifyBudgetStop } from './budget-stop.js'
import { handleCancelStop } from './cancel-stop.js'
import { completeRunExecution } from './completion.js'
import { prepareApprovalSuspend, suspendRunForApproval } from './approval-suspend.js'
import { prepareCardSuspend, suspendRunForCard } from './card-suspend.js'
import { applySuspendedState, persistSuspensionCheckpoint } from './run-suspend.js'
import { suspendRunForOutcomeAccess } from './access-suspend.js'
import { suspendRunForKelpie } from './kelpie-suspend.js'
import type { DocumentStreamRecorder } from './document-stream.js'
import { handleRunExecutionFailure } from './failure.js'
import { stripLeadingSectionTag } from './notification-summary.js'
import type { RunInference } from './run-inference.js'
import { EmptyProviderResponseError, ProviderOutputLimitError } from '../output-finalization.js'
import type { RunExecutionSetup } from './run-setup.js'
import {
  applyRunStopContinuation,
  prepareRunPause,
  prepareRunStop,
} from './run-stop.js'
import type { ExecutionDependencies, RunContext, RunPlanContext } from './types.js'
import { resolveRollingWatch } from './watch-status-gate.js'
import { isContentlessAfterReacting } from './working-marker.js'
import { isMarkedDone } from './one-on-one-plan.js'
import { changedChatTickets, ticketProgressDisposition } from './ticket-progress.js'
import { concludesQuietly } from './channel-policy-admission.js'

export type RunLoopOutcome = 'cancelled' | 'completed' | 'failed' | null

/**
 * Finish a successful loop or one of its classified stops. Keeping this
 * separate from run claiming makes the approval interruption follow the same
 * checkpoint-first terminal discipline as budget and cancellation stops.
 */
export const handleRunLoopOutcome = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    documentStream: DocumentStreamRecorder
    handoffLocator: DeepWaterHandoffRunLocator | null
    inference: RunInference
    invocations: InvocationRecord[]
    loopResult: LoopResult
    planContext: RunPlanContext
    prompt: string
    reacted: boolean
    setup: RunExecutionSetup
    streamStarted: boolean
  },
): Promise<RunLoopOutcome> => {
  await revalidateInvestigation(deps, payload, context)
  const responseText = stripLeadingSectionTag(input.loopResult.finalText)

  if (input.loopResult.pendingApproval && !input.handoffLocator) {
    // A gate is an interruption, not a completed tool call: no partially
    // streamed document may become durable while the run waits for a human.
    await input.documentStream.finalizeOutstanding('approval_required')
    const suspendPlan = await prepareApprovalSuspend(deps, context, {
      approval: {
        id: input.loopResult.pendingApproval.approvalId,
        notice: input.loopResult.pendingApproval.notice,
        toolName: input.loopResult.pendingApproval.toolName,
      },
      goal: input.prompt,
      inference: input.inference,
      invocationSink: input.invocations,
      lastAssistantText: responseText,
      messages: input.loopResult.messages,
      priorGeneration: input.setup.checkpoint?.generation ?? 0,
    })
    await suspendRunForApproval(deps, payload, context, {
      ...suspendPlan,
      invocations: input.loopResult.invocations,
      responseText,
    })
    return null
  }

  if (input.loopResult.pendingInput && !input.handoffLocator) {
    if ('kelpieJobId' in input.loopResult.pendingInput) {
      await input.documentStream.finalizeOutstanding('kelpie_result')
      await suspendRunForKelpie(deps, payload, context, {
        jobId: input.loopResult.pendingInput.kelpieJobId, goal: input.prompt, inference: input.inference,
        invocations: input.invocations, loopResult: input.loopResult, responseText,
        priorGeneration: input.setup.checkpoint?.generation ?? 0,
      })
      return null
    }
    if ('workerAssignmentId' in input.loopResult.pendingInput) {
      const assignmentId = input.loopResult.pendingInput.workerAssignmentId
      if (assignmentId !== context.run.delegationInvocationId) throw new Error('Worker wait assignment changed')
      await input.documentStream.finalizeOutstanding('capability_required')
      await persistSuspensionCheckpoint(deps, context, {
        eventPayload: { workerAssignmentId: assignmentId }, reason: 'capability_required',
        workingNote: 'The exact worker assignment is waiting for the parent to extend permitted capability discovery. '
          + 'The admitted working view and evidence remain durable; resume this assignment with the expanded projection.',
        goal: input.prompt, inference: input.inference, invocationSink: input.invocations,
        lastAssistantText: responseText, messages: input.loopResult.messages,
        priorGeneration: input.setup.checkpoint?.generation ?? 0,
      })
      await applySuspendedState(deps, payload, context, {
        agentStatus: 'waiting_input', runStatus: 'waiting_input', invocations: input.loopResult.invocations,
      })
      return null
    }
    if ('accessBlockId' in input.loopResult.pendingInput) {
      await input.documentStream.finalizeOutstanding('access_required')
      await suspendRunForOutcomeAccess(deps, payload, context, {
        accessBlockId: input.loopResult.pendingInput.accessBlockId,
        goal: input.prompt,
        inference: input.inference,
        invocationSink: input.invocations,
        loopResult: input.loopResult,
        responseText,
        priorGeneration: input.setup.checkpoint?.generation ?? 0,
      })
      return null
    }
    // Waiting on a card is an interruption like an approval: nothing
    // half-streamed becomes durable while a person is deciding.
    await input.documentStream.finalizeOutstanding('card_response')
    const suspendPlan = await prepareCardSuspend(deps, context, {
      cardId: 'appConnectionRequestId' in input.loopResult.pendingInput
        ? input.loopResult.pendingInput.appConnectionRequestId : input.loopResult.pendingInput.cardId,
      appConnection: 'appConnectionRequestId' in input.loopResult.pendingInput,
      goal: input.prompt,
      inference: input.inference,
      invocationSink: input.invocations,
      lastAssistantText: responseText,
      messages: input.loopResult.messages,
      priorGeneration: input.setup.checkpoint?.generation ?? 0,
    })
    await suspendRunForCard(deps, payload, context, {
      ...suspendPlan,
      invocations: input.loopResult.invocations,
      responseText,
    })
    return null
  }

  if (input.loopResult.cancelled && !input.handoffLocator) {
    await input.documentStream.finalizeOutstanding('cancelled')
    await handleCancelStop(
      deps,
      payload,
      context,
      input.planContext,
      input.loopResult,
      responseText,
    )
    return 'cancelled'
  }

  // Stop abandons; pause keeps the run's place. It lands only at a settled
  // boundary, so a document still writing here was stopped by the person.
  if (input.loopResult.paused && !input.handoffLocator) {
    await input.documentStream.finalizeOutstanding('cancelled')
    const hadPartialText = !context.conversationReturn && responseText.trim().length > 0
    const pause = await prepareRunPause(deps, payload, context, {
      goal: input.prompt,
      hadPartialText,
      inference: input.inference,
      invocationSink: input.invocations,
      loopResult: input.loopResult,
      priorGeneration: input.setup.checkpoint?.generation ?? 0,
    })
    const stopped = await completeRunExecution(deps, payload, context, input.planContext, {
      stopStats: input.loopResult,
      invocations: input.loopResult.invocations,
      iterations: input.loopResult.iterations,
      memories: input.setup.memories,
      messageMetadata: { runStop: pause.runStopMetadata },
      ...(context.conversationReturn && pause.runStopMetadata.continuable ? {
        returnHandover: { kind: 'paused' as const },
      } : {}),
      responseText: context.conversationReturn
        ? pause.runStopMetadata.continuable ? pause.notice.key : ''
        : hadPartialText ? responseText : pause.notice.key,
      toolCallsUsed: input.loopResult.toolCallsUsed,
    })
    return stopped ?? 'completed'
  }

  if (input.loopResult.exhaustedBudget && !input.handoffLocator) {
    await input.documentStream.finalizeOutstanding('budget_stopped')
    const hadPartialText = responseText.trim().length > 0
    const stopPlan = await prepareRunStop(deps, payload, context, {
      goal: input.prompt,
      hadPartialText,
      inference: input.inference,
      invocationSink: input.invocations,
      loopResult: {
        ...input.loopResult,
        exhaustedBudget: input.loopResult.exhaustedBudget,
      },
      priorGeneration: input.setup.checkpoint?.generation ?? 0,
    })
    if (context.conversationReturn) {
      const stopped = await completeRunExecution(deps, payload, context, input.planContext, {
        stopStats: input.loopResult,
        invocations: input.loopResult.invocations, iterations: input.loopResult.iterations,
        memories: input.setup.memories, responseText: '', toolCallsUsed: input.loopResult.toolCallsUsed,
        ...(stopPlan.continuation.kind === 'auto' && stopPlan.checkpointId
          ? { returnHandover: { kind: 'auto' as const, checkpointId: stopPlan.checkpointId } } : {}),
      })
      return stopped ?? 'completed'
    }
    if (hadPartialText) {
      await completeRunExecution(deps, payload, context, input.planContext, {
        stopStats: input.loopResult,
        invocations: input.loopResult.invocations,
        iterations: input.loopResult.iterations,
        memories: input.setup.memories,
        messageMetadata: { runStop: stopPlan.runStopMetadata },
        responseText: responseText,
        toolCallsUsed: input.loopResult.toolCallsUsed,
      })
    } else {
      await persistInvocationLedgerEvents(deps.prisma, {
        actorContext: payload.actorContext,
        agentId: context.agent.id,
        invocations: input.loopResult.invocations,
        runId: context.run.id,
      })
      const outcome = await handleRunExecutionFailure(deps, payload, context, {
        stopStats: input.loopResult,
        error: new Error(`Run stopped at ${classifyBudgetStop(input.loopResult.exhaustedBudget)}`),
        planContext: input.planContext,
        streamStarted: input.streamStarted,
        terminalMessage: stopPlan.notice.key,
        terminalMessageMetadata: { runStop: stopPlan.runStopMetadata },
      })
      if (outcome === 'cancelled') return outcome
    }
    // Enqueued only after this run is terminal, so the per-(agent, thread)
    // single-run invariant is never broken to force a continuation.
    await applyRunStopContinuation(deps, payload, context, stopPlan)
    return hadPartialText ? 'completed' : 'failed'
  }

  if (input.loopResult.incompleteReason && !input.handoffLocator) {
    await input.documentStream.finalizeOutstanding('run_failed')
    await persistInvocationLedgerEvents(deps.prisma, {
      actorContext: payload.actorContext,
      agentId: context.agent.id,
      invocations: input.loopResult.invocations,
      runId: context.run.id,
    })
    return handleRunExecutionFailure(deps, payload, context, {
      stopStats: input.loopResult,
      error: input.loopResult.incompleteReason === 'provider_output_limit'
        ? new ProviderOutputLimitError()
        : new EmptyProviderResponseError(),
      planContext: input.planContext,
      streamStarted: input.streamStarted,
      terminalMessage: responseText,
    })
  }

  await restoreMailAutomationDeliveryState(deps, context)
  const mailOutcome = context.mailAutomationNeedsAttention ? 'notify'
    : context.mailAutomation && !await isArrivalWatchWake(deps, context)
      ? await judgeMailAutomationOutcome(input.inference.runUtility, {
        prompt: input.prompt, responseText, invocations: input.loopResult.invocations,
      }) : undefined
  const reactionWasTheAnswer = isContentlessAfterReacting(input.reacted, responseText)
  const progress = reactionWasTheAnswer || mailOutcome || input.handoffLocator ? null
    : await ticketProgressDisposition(context, input.inference.decide, {
      prompt: input.prompt, responseText,
    })
  const cards = input.handoffLocator || mailOutcome ? [] : progress ?? changedChatTickets(context)
  const concludedQuietly = progress !== null || mailOutcome === 'silent'
    || (!reactionWasTheAnswer && concludesQuietly(payload, responseText, context.run.triggerId))
  const rollingWatch = concludedQuietly ? null : await resolveRollingWatch(deps, payload, context, {
    decide: input.inference.decide,
    responseText,
    runUtility: input.inference.runUtility,
  })
  // A prepared call that ran on its own has nothing to say: its answer is marked done.
  const markedDone = (input.loopResult.preparedCompleted === true && !input.reacted)
    || isMarkedDone(context.oneOnOnePlan, input.reacted, responseText)

  const stopped = await completeRunExecution(deps, payload, context, input.planContext, {
    stopStats: input.loopResult,
    invocations: input.loopResult.invocations,
    iterations: input.loopResult.iterations,
    memories: input.setup.memories,
    responseText: context.mailDecisionCardDelivered && !context.mailAutomationToolFailed ? '' : responseText,
    ...(input.loopResult.notificationSummary ? { notificationSummary: input.loopResult.notificationSummary } : {}),
    ...(mailOutcome ? { mailOutcome } : {}),
    ...(rollingWatch ? { rollingWatch } : {}),
    ...(reactionWasTheAnswer ? { reactionWasTheAnswer: true } : {}),
    ...(markedDone ? { markedDone: true } : {}),
    ...(concludedQuietly ? { concludedQuietly: true } : {}),
    ...(cards.length ? { progress: cards } : {}),
    toolCallsUsed: input.loopResult.toolCallsUsed,
  })
  return stopped ?? 'completed'
}
