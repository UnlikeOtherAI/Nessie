import { readContextView } from './context-state-store.js'
import { settleGoalTurn } from '../outcome-jobs/goal-dispatch.js'
import type { InvocationRecord, ProviderMessage } from '@nessie/runtime'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { LoopResult } from '../agentic-loop.js'
import {
  buildBudgetStopNotice,
  classifyBudgetStop,
  recordBudgetStopEvent,
  type StopContinuation,
} from './budget-stop.js'
import {
  buildCheckpointNotePrompt,
  mechanicalCheckpointNote,
  parseCheckpointNote,
} from './checkpoint-note.js'
import { runReplyBasis } from './agent-message.js'
import { persistRunCheckpoint } from './checkpoint.js'
import { enqueueAutoContinuation, isInteractiveRun, shouldAutoContinue } from './continuation.js'
import type { RunInference } from './run-inference.js'
import type { ExecutionDependencies, RunContext } from './types.js'

// The graceful stop (spec §3, §5, §6): the loop has already reserved headroom,
// so the run can still afford one bounded model call to write down what it
// learned before the notice goes out.
//
// Everything here is best-effort around the *delivery* of the stop: a failed
// note, checkpoint, or continuation must never turn a stopped run into a
// crashed one — the user still gets their partial answer and an explanation.

// Wind-down (spec §3a): injected by the loop as a one-time system message when
// an interactive, non-handoff run crosses WIND_DOWN_FRACTION of any budget
// dimension. The model — not a notice — decides what it can hand over; the
// hard stop below remains only as insurance when it overruns the reserve.
export const WIND_DOWN_INSTRUCTION =
  'Budget notice: this run is approaching its limit and the system will stop '
  + 'it soon. Do not open new lines of work (no new sub-agents, searches, or '
  + 'research jobs). Using only what you already have, deliver your best '
  + 'complete answer to the user now. If parts are unfinished, say plainly '
  + 'what is done and what remains — the user can reply to have you continue.'

export type RunStopPlan = {
  checkpointId: string | null
  goalToolCallsUsed?: number
  continuation: StopContinuation
  notice: string
  /** Written onto the notice message so admin can render Continue (§6). */
  runStopMetadata: {
    checkpointId?: string
    continuable: boolean
    runId: string
    stopReason: string
  }
}

export const generateCheckpointNote = async (
  inference: RunInference,
  invocationSink: InvocationRecord[],
  input: { goal: string; lastAssistantText: string; messages: ProviderMessage[] },
): Promise<{ note: string; sources: { title?: string; url: string }[] }> => {
  try {
    const result = await inference.runUtility(
      [{
        content: buildCheckpointNotePrompt({ goal: input.goal, messages: input.messages }),
        role: 'user',
      }],
      [],
    )
    invocationSink.push(...result.invocations)
    const raw = result.outputText?.trim()
    if (raw) return parseCheckpointNote(raw)
  } catch (error) {
    console.error('[worker] checkpoint note generation failed', error)
  }
  return mechanicalCheckpointNote({
    goal: input.goal,
    lastAssistantText: input.lastAssistantText,
  })
}

/**
 * Produce the checkpoint (note + row + `run.checkpointed` event) and decide how
 * the work gets continued, then build the member-visible notice.
 */
export const prepareRunStop = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    goal: string
    hadPartialText: boolean
    inference: RunInference
    invocationSink: InvocationRecord[]
    loopResult: LoopResult & { exhaustedBudget: NonNullable<LoopResult['exhaustedBudget']> }
    /** Generation of the checkpoint this run consumed, 0 when it started fresh. */
    priorGeneration: number
  },
): Promise<RunStopPlan> => {
  const stopReason = classifyBudgetStop(input.loopResult.exhaustedBudget)
  const generation = input.priorGeneration + 1

  let checkpointId: string | null = null
  try {
    // The cumulative root is already out of capacity. Do not attempt another
    // paid model call for the note; preserve the transcript with a mechanical one.
    const { note, sources } = input.loopResult.exhaustedBudget === 'root_allowance'
      ? mechanicalCheckpointNote({ goal: input.goal, lastAssistantText: input.loopResult.finalText })
      : await generateCheckpointNote(
        input.inference,
        input.invocationSink,
        {
          goal: input.goal,
          lastAssistantText: input.loopResult.finalText,
          messages: input.loopResult.messages,
        },
      )
    checkpointId = await persistRunCheckpoint(deps.prisma, {
      agentId: context.agent.id,
      // The note is built from the run's raw transcript including verbatim tool
      // output, so it inherits what the run consumed.
      basis: runReplyBasis(context),
      disclosureSources: context.consumedSources.privateConversationSources(),
      generation,
      note,
      organizationId: context.channel.organizationId,
      reason: stopReason,
      rootMessageId: context.replyRootMessageId ?? null,
      runId: context.run.id,
      sources,
      taskId: context.task.id,
      threadId: context.run.threadId,
    })
  } catch (error) {
    console.error('[worker] failed to persist run checkpoint for run', context.run.id, error)
  }

  await recordBudgetStopEvent(
    deps.prisma,
    context.task.id,
    input.loopResult.exhaustedBudget,
    input.loopResult,
    input.hadPartialText,
    checkpointId,
  )

  const canContinue = input.loopResult.exhaustedBudget !== 'root_allowance'
  const willAutoContinue = canContinue && checkpointId !== null
    && shouldAutoContinue({ generation, payload,
      goalBound: Boolean(context.run.goalOwnerId && context.run.goalOwnerKind) })
  const continuation: StopContinuation = willAutoContinue
    ? { kind: 'auto', part: generation + 1 }
    : canContinue && checkpointId !== null && isInteractiveRun(payload)
      ? { kind: 'reply' }
      : { kind: 'none' }

  return {
    checkpointId,
    goalToolCallsUsed: input.loopResult.toolCallsUsed,
    continuation,
    notice: buildBudgetStopNotice(
      input.loopResult.exhaustedBudget,
      input.loopResult,
      input.hadPartialText,
      continuation,
    ),
    runStopMetadata: {
      ...(checkpointId ? { checkpointId } : {}),
      continuable: canContinue && checkpointId !== null && continuation.kind === 'reply',
      runId: context.run.id,
      stopReason,
    },
  }
}

/**
 * A wound-down run that delivered (spec §3a): the model finished on its own
 * terms after the wind-down instruction, so the run completes with the model's
 * words as the handover — no system notice. The checkpoint is still produced
 * quietly (reason `wound_down`) so a reply or the Continue button resumes with
 * full state. Returns null when the checkpoint could not be produced; the run
 * still completes normally, it just loses the resume affordance.
 *
 * A pause takes the same handover with reason `paused` (`prepareRunPause`):
 * a person asked the run to stop and keep its place, so it is continuable
 * whoever started it.
 */
export const prepareWindDownHandover = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    goal: string
    inference: RunInference
    invocationSink: InvocationRecord[]
    loopResult: LoopResult
    priorGeneration: number
    reason: 'paused' | 'wound_down'
  },
): Promise<RunStopPlan['runStopMetadata'] | null> => {
  try {
    const view = await readContextView(deps.prisma, context.run.id)
    // A paused root cannot spend. The durable manifest, exact assignment and
    // evidence already survive; its resume note is only a contextual doorway.
    const { note, sources } = view
      ? { note: `Work paused at durable context revision ${view.manifest.revision}. `
        + 'Resume the protected assignment and recover retained evidence through context_view.', sources: [] }
      : await generateCheckpointNote(input.inference, input.invocationSink, {
        goal: input.goal, lastAssistantText: input.loopResult.finalText, messages: input.loopResult.messages,
      })
    const checkpointId = await persistRunCheckpoint(deps.prisma, {
      agentId: context.agent.id,
      basis: runReplyBasis(context),
      disclosureSources: context.consumedSources.privateConversationSources(),
      generation: input.priorGeneration + 1,
      note,
      organizationId: context.channel.organizationId,
      reason: input.reason,
      rootMessageId: context.replyRootMessageId ?? null,
      runId: context.run.id,
      sources,
      taskId: context.task.id,
      threadId: context.run.threadId,
    })
    return {
      checkpointId,
      continuable: input.reason === 'paused' || isInteractiveRun(payload),
      runId: context.run.id,
      stopReason: input.reason,
    }
  } catch (error) {
    console.error(`[worker] failed to checkpoint ${input.reason} run`, context.run.id, error)
    return null
  }
}

// Member-visible copy for a paused run, appended to (or standing in for) its
// partial answer. Units of work only, like every stop notice.
export const buildPauseStopNotice = (hadPartialText: boolean, continuable: boolean): string => {
  const next = continuable
    ? 'Reply or press Continue to pick up where it stopped.'
    : 'Its place could not be saved; reply to have me start again.'
  return hadPartialText
    ? `_⏸️ This run was paused here, so the answer above may be incomplete. ${next}_`
    : `⏸️ This run was paused before it produced an answer. ${next}`
}

/**
 * A run a person paused (`POST /api/runs/:id/pause`): the wind-down handover
 * with reason `paused` — a checkpoint whose note a Continue press or a reply
 * resumes — its `run.paused` event saying who asked and when, and the notice
 * stamped `runStop` so the admin offers Continue on it.
 */
export const prepareRunPause = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    goal: string
    hadPartialText: boolean
    inference: RunInference
    invocationSink: InvocationRecord[]
    loopResult: LoopResult
    priorGeneration: number
  },
): Promise<{ notice: string; runStopMetadata: RunStopPlan['runStopMetadata'] }> => {
  const handover = await prepareWindDownHandover(deps, payload, context, { ...input, reason: 'paused' })
  const request = await deps.prisma.run.findUnique({
    where: { id: context.run.id },
    select: { pauseRequestedAt: true, pauseRequestedByUserId: true },
  })
  await deps.prisma.taskEvent.create({
    data: {
      eventType: 'run.paused',
      payload: {
        checkpointId: handover?.checkpointId ?? null,
        costCents: input.loopResult.totalCostCents,
        hadPartialText: input.hadPartialText,
        iterations: input.loopResult.iterations,
        pauseRequestedAt: request?.pauseRequestedAt?.toISOString() ?? null,
        pausedByUserId: request?.pauseRequestedByUserId ?? null,
        tokensUsed: input.loopResult.totalTokensUsed,
        toolCallsUsed: input.loopResult.toolCallsUsed,
        wallclockMs: input.loopResult.wallclockMs,
      },
      taskId: context.task.id,
    },
  })
  return {
    notice: buildPauseStopNotice(input.hadPartialText, handover !== null),
    runStopMetadata: handover ?? { continuable: false, runId: context.run.id, stopReason: 'paused' },
  }
}

/**
 * Enqueue the continuation run planned by `prepareRunStop`. Called AFTER the
 * stopping run has been terminalized, so the (agent, thread) single-run
 * invariant holds; a busy slot makes the continuation wait for it
 * (`startAutoContinuation`), because the run holding it resumes no checkpoint
 * it was not handed.
 */
export const applyRunStopContinuation = async (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  plan: RunStopPlan,
): Promise<void> => {
  if (context.run.goalOwnerId && context.run.goalOwnerKind) {
    await settleGoalTurn(deps.prisma, payload, { toolCalls: plan.goalToolCallsUsed ?? 0 })
    return
  }
  if (plan.continuation.kind !== 'auto' || !plan.checkpointId) return
  try {
    const runId = await enqueueAutoContinuation(deps, payload, context, {
      checkpointId: plan.checkpointId,
    })
    console.log(runId
      ? `[worker] run ${context.run.id} auto-continued as ${runId}`
      : `[worker] run ${context.run.id} auto-continuation is waiting for its thread`)
  } catch (error) {
    console.error('[worker] failed to enqueue auto-continuation for run', context.run.id, error)
  }
}
