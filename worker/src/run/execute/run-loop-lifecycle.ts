import { publishReplyDelta } from './reply-stream.js'
import { hasInvestigation, investigationReceipts } from './investigation-receipts.js'
import { goalWorkSettled } from './goal-loop-disposition.js'
import { POLICY_WORK_QUIET_MARK, type InvocationRecord } from '@nessie/runtime'
import { ContextDurabilityError } from './context-state-store.js'
import { DEFAULT_TIME_ZONE, parseAgentId, parseRunId, type RunExecuteJobPayload } from '@nessie/schemas'
import type { AgenticLoopInput } from '../agentic-loop-types.js'
import { runContextCompaction } from '../context-compaction.js'
import { isDesignerRun } from './design-turn.js'
import { reviewFollowUp, type CompletionReviewOptions } from '../follow-up-review.js'
import { summarizeToolInput } from '../tool-util.js'
import { persistCurrentRunBasis, runReplyIsRestricted } from './agent-message.js'
import type { ConversationReader } from './conversation-arrivals.js'
import type { ConversationWatermark } from './conversation-watermark.js'
import type { CrashCheckpointWriter } from './crash-checkpoint.js'
import { setAgentStatus } from './lifecycle.js'
import { publishAgentStatus } from './realtime.js'
import { replyDestination } from './reply-delivery.js'
import type { RunInference } from './run-inference.js'
import { createRunArrivals } from './run-arrivals.js'
import { createRoundClock } from './run-clock.js'
import { buildScopes } from './scopes.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import type { ToolProgressDescriber } from './tool-progress.js'
import { recordToolEnd, ticketToolHasPrivateContent } from './tool-events.js'
import { recordTicketProgress } from './ticket-progress.js'
import { isTicketWorkRun } from './ticket-work-setup.js'
import { withTriggerWords } from './trigger-words.js'
import type { ExecutionDependencies, RunContext } from './types.js'

/**
 * Run-owned lifecycle hooks: cancellation and pause, what reaches the run
 * while it works, retained context, progress and checkpoints.
 */
export const createRunLoopLifecycle = (
  deps: ExecutionDependencies,
  payload: RunExecuteJobPayload,
  context: RunContext,
  input: {
    /** How the run reads its conversation while it works, and where its reading stands. */
    conversation: { reader: ConversationReader; watermark: ConversationWatermark | null; clockShownAt?: Date | null }
    crashCheckpoint: CrashCheckpointWriter
    /** What each call reads as in the thought process (`tool-progress.ts`). */
    describeTool: ToolProgressDescriber
    inference: RunInference
    invocationSink: InvocationRecord[]
    normalizeToolName: (name: string) => string
    /** The run's stored `Run.steeringRequesterUserId`: null takes nothing mid-run. */
    steeringRequesterUserId: string | null
    thinkingRecorder: ThinkingRecorder
  },
): Pick<AgenticLoopInput,
  'arrivals' | 'checkCancelled' | 'checkPaused' | 'checkWorkSettled' | 'compactContext' | 'callbacks'
  | 'reviewCompletion'> => {
  const { normalizeToolName } = input
  const ticketWorkRun = isTicketWorkRun(payload.actorContext)
  let continuationPending = false
  // Set when a ticket-work run cleanly schedules its own check-back or hands
  // control back to an active T3 session (cleared if any later tool call fails),
  // and track non-correctable failures so clean silent (`✅`) or handoff exits
  // skip the full-context `follow_up_review` replay without hiding errors.
  let ticketWorkCheckBackSet = false
  let ticketWorkCleanHandoff = false
  let ticketWorkHadFailure = false
  const workSettled = async (boundary?: 'effects') => {
    if (context.boardResearchWorkId) {
      const work = await deps.prisma.agentTicketWork.findFirst({ where: { id: context.boardResearchWorkId,
        agentId: context.agent.id, threadId: context.run.threadId },
      select: { researchReadyEventId: true, status: true } })
      if (work?.researchReadyEventId && work.status === 'done') return true
    }
    return goalWorkSettled(deps.prisma, context, boundary)
  }
  return {
    arrivals: createRunArrivals(deps, context, {
      // Told the time when its prompt was prepared, just now, unless it resumed an older transcript.
      clock: createRoundClock(input.conversation.reader.timeZone ?? DEFAULT_TIME_ZONE,
        input.conversation.clockShownAt === undefined ? new Date() : input.conversation.clockShownAt),
      crashCheckpoint: input.crashCheckpoint,
      reader: input.conversation.reader,
      requesterUserId: context.emailTriggerReply ? null : input.steeringRequesterUserId,
      thoughtLog: input.thinkingRecorder,
      watermark: input.conversation.watermark,
    }),
    checkWorkSettled: workSettled,
    reviewCompletion: async (messages, outputText, options) => {
      if (await workSettled()) {
        return { needsFollowUp: false, reason: 'The Goal owner settled this work turn.', invocations: [] }
      }
      if (context.run.delegationAwaitingResults) return { needsFollowUp: false, reason: 'Waiting for delegated results.', invocations: [] }
      if (ticketWorkRun && !context.supervision && !ticketWorkHadFailure) {
        if (ticketWorkCheckBackSet) {
          return { needsFollowUp: false, reason: 'This ticket work run scheduled its next check-back.', invocations: [] }
        }
        if (ticketWorkCleanHandoff) {
          return { needsFollowUp: false, reason: 'This ticket work run handed off cleanly to the coding session.', invocations: [] }
        }
        if (outputText.trim() === POLICY_WORK_QUIET_MARK) {
          return { needsFollowUp: false, reason: 'This ticket work run concluded cleanly with the quiet mark.', invocations: [] }
        }
      }
      // A design is watched while it is written: the person has already seen what was saved.
      if (isDesignerRun(context) && deps.pageDrafts?.hasSaved() && !context.supervision) {
        return { needsFollowUp: false, reason: 'The design was saved in front of the person.', invocations: [] }
      }
      await input.thinkingRecorder.appendStatus('checking_completion')
      const { tools, ...reviewOptions } = options ?? {}
      // A local host still holds the main call's prefix, so the review continues
      // that call. The other lanes ask Jev, then a fresh reviewer over a digest.
      let continuation: CompletionReviewOptions['continuation']
      if (input.inference.lane === 'local') {
        if (!tools) throw new Error('The completion review needs the tools of the call it continues.')
        continuation = { tools }
      }
      // A supervised member's run: the same review also judges whether a
      // supervisor should know (docs/standards/safeguarding-review.md).
      const supervision = context.supervision ? await context.supervision.reviewInput() : undefined
      const review = await reviewFollowUp(
        input.inference.runUtility, messages, outputText, input.invocationSink, input.inference.decide, {
          ...reviewOptions, replyPlacement: replyDestination(context.replyRootMessageId),
          ...(continuation ? { continuation } : {}),
          ...(supervision ? { supervision } : {}),
        },
      )
      await context.supervision?.note(review.supervision)
      continuationPending = review.needsFollowUp
      return review
    },
    // Cooperative-cancel probe: a cheap status read the loop consults between
    // iterations and after each tool-call batch. `POST /api/v1/agents/runs/:id/cancel`
    // stamps `cancelRequestedAt`; the loop then exits and run-job terminalizes
    // the run as `cancelled` via the classified-stop machinery.
    checkCancelled: async () => {
      const row = await deps.prisma.run.findUnique({
        where: { id: context.run.id },
        select: { cancelRequestedAt: true },
      })
      return row?.cancelRequestedAt != null
    },
    // The same read for `POST /api/v1/agents/runs/:id/pause`'s flag. The loop asks it
    // after the cancel probe at the same boundaries and hands back a paused
    // result, which `run-outcome.ts` checkpoints (`stopReason: 'paused'`).
    checkPaused: async () => {
      const row = await deps.prisma.run.findUnique({
        where: { id: context.run.id },
        select: { pauseRequestedAt: true },
      })
      return row?.pauseRequestedAt != null
    },
    compactContext: async ({ messages, targetTokens }) =>
      runContextCompaction({
        generateNote: async (prompt) => {
          const result = await input.inference.runUtility(
            [{ content: prompt, role: 'user' }],
            [],
          )
          // Compaction is inference the run paid for: it counts in the run's
          // totals and against the backstop like any other call.
          input.invocationSink.push(...result.invocations)
          return result.outputText
        },
        messages,
        targetTokens,
      }),
    callbacks: {
      onIterationStart: async (iteration) => {
        context.loopProgress = { iterations: iteration, toolCallsUsed: context.loopProgress?.toolCallsUsed ?? 0 }
        // A rejected draft may still be cancelled before its next iteration.
        // Announce continuation only when work actually resumes.
        if (continuationPending) {
          continuationPending = false
          await input.thinkingRecorder.appendStatus('continuing')
        }
        await deps.realtimeTransport.publishWs(buildScopes(context), {
          data: {
            agentId: parseAgentId(context.agent.id),
            iteration,
            runId: parseRunId(context.run.id),
          },
          event: 'agent.iteration',
        })
      },
      onToolCallStart: async (toolName, _args, providerCallId) => {
        const startedAt = new Date()
        // Tool activity is part of the thought process, not a separate feed.
        // The line goes under the offered name, the one a watching call
        // rewrites it by, whatever prefix the provider put on the call, and
        // is keyed by the provider's call id, the one its ToolCall links by.
        // It says what the call does; the arguments stay on the ToolCall.
        const offeredName = normalizeToolName(toolName)
        const selectedEvidence = hasInvestigation(context)
        const privateTicketInput = ticketToolHasPrivateContent(offeredName)
        await input.thinkingRecorder.appendToolLine(
          selectedEvidence ? 'tool' : offeredName,
          providerCallId,
          selectedEvidence || privateTicketInput ? undefined
            : offeredName === 'system_tool_feedback' ? 'Report system procedure feedback' : input.describeTool(offeredName, _args),
        )
        await setAgentStatus(deps.prisma, context.agent.id, 'executing')
        await publishAgentStatus(deps.realtimeTransport, context, {
          currentRunId: context.run.id,
          ...(selectedEvidence ? {} : { currentToolName: toolName }),
          currentToolStartedAt: startedAt.toISOString(),
          status: 'executing',
        })
        // Tool arguments are model-visible content. A restricted run can carry
        // private reply bytes into a later `send_message` or other tool call,
        // so channel-wide WebSocket subscribers receive the same content-free
        // marker as they do for a restricted message rather than its summary.
        const restricted = selectedEvidence || privateTicketInput || runReplyIsRestricted(context)
        await deps.realtimeTransport.publishWs(buildScopes(context), {
          data: restricted
            ? {
                agentId: parseAgentId(context.agent.id),
                restricted: true as const,
                runId: parseRunId(context.run.id),
              }
            : {
                agentId: parseAgentId(context.agent.id),
                inputSummary: offeredName === 'card_post' ? 'Preparing a card'
                  : offeredName === 'system_tool_feedback' ? 'System procedure feedback' : summarizeToolInput(_args),
                runId: parseRunId(context.run.id),
                toolName,
              },
          event: 'agent.tool.start',
        })
      },
      onToolCallEnd: async (
        toolName,
        _argumentsValue,
        result,
        durationMs,
        success,
        inputSummary,
        startedAt,
        connectorUsage,
        toolCallRecordId,
        providerCallId,
        outcome,
      ) => {
        const offeredName = normalizeToolName(toolName)
        recordTicketProgress(context, offeredName, _argumentsValue, success)
        if (ticketWorkRun) {
          if (!success && !outcome?.correctable) {
            context.ticketToolFailed = true
            ticketWorkHadFailure = true
          }
          if (offeredName === 'check_back_in' && success) {
            ticketWorkCheckBackSet = true
          } else if (success && (
            offeredName === 'dev_thread_start'
            || offeredName === 'dev_thread_send'
            || offeredName === 'dev_thread_move'
            || offeredName === 'dev_thread_organize'
            || (offeredName === 'dev_thread_coordinate'
              && typeof _argumentsValue === 'object' && _argumentsValue !== null
              && ['decide', 'escalate'].includes(String((_argumentsValue as Record<string, unknown>).action ?? '')))
          )) {
            ticketWorkCleanHandoff = true
          } else if (!success) {
            ticketWorkCheckBackSet = false
            ticketWorkCleanHandoff = false
          }
        }
        if (offeredName === 'card_post') await context.cardPreviews?.discard(providerCallId)
        if (context.mailAutomation && !success && !outcome?.correctable) {
          context.mailAutomationNeedsAttention = true
          context.mailAutomationToolFailed = true
        }
        // A read tool may have just added source provenance to the live sink.
        // Tool summaries and previews are durable, so record that provenance
        // before making either one observable through the activity APIs.
        await persistCurrentRunBasis(deps.prisma, context)
        const recordedId = await recordToolEnd(deps, context, payload.actorContext, {
          durationMs,
          inputSummary,
          outputPreview: result.slice(0, 1200),
          startedAt,
          success,
          toolName: ticketToolHasPrivateContent(offeredName) ? offeredName : toolName,
          connectorUsage,
          toolCallRecordId,
          ...(outcome?.correctable ? { correctable: true } : {}),
        })
        // The thought log's line for this call names its ToolCall, which is
        // how the thought-process dialog finds the call's screenshots.
        await input.thinkingRecorder.linkToolCall(providerCallId, recordedId)
        await setAgentStatus(deps.prisma, context.agent.id, 'thinking')
        await publishAgentStatus(deps.realtimeTransport, context, {
          currentRunId: context.run.id,
          status: 'thinking',
        })
        return recordedId
      },
      onTextDelta: async (delta) => {
        if (input.inference.consumeStreamedFlag() || context.mailAutomation
          || context.progressTickets?.size || ticketWorkRun
          || (context.run.triggerId && payload.interactive !== true)) {
          return
        }
        // Same gate as the streaming path in `run-inference.ts`: the live lane
        // is a thread-wide broadcast and cannot withhold per viewer.
        if (hasInvestigation(context) || runReplyIsRestricted(context)) {
          return
        }
        await publishReplyDelta(deps, context, delta)
      },
      onBudgetExhausted: async (reason) => {
        console.warn(`[worker] Agentic loop budget exhausted: ${reason} for run ${context.run.id}`)
      },
      // A model-facing context edit is durable only with its matching transcript.
      // Refuse progression when the lease or storage write cannot prove that.
      onCheckpoint: async (state) => {
        context.loopProgress = { iterations: state.iterations, toolCallsUsed: state.toolCallsUsed }
        await persistCurrentRunBasis(deps.prisma, context)
        const investigation = investigationReceipts(context.investigationCitations)
        if (!await input.crashCheckpoint.write(withTriggerWords({ ...state, investigationReceipts: investigation },
          context))) {
          throw new ContextDurabilityError('The working transcript could not be checkpointed')
        }
      },
    },
  }
}
