import type { AgentRunNotice } from '@nessie/schemas'
import type { ConnectorUsage, ProviderToolCall } from '@nessie/runtime'
import type { AgentCardSuspension, WorkerEvidenceReceipt } from './tool-types.js'
export type { AgentCardSuspension } from './tool-types.js'
import { circuitBreakerKey, ToolCircuitBreaker } from './circuit-breaker.js'
import { runInterruptionOf } from './execute/run-control.js'
import { guardToolCall, INTERRUPTED_CALL_OUTPUT } from './tool-call-guard.js'
import { isFatalToolExecutionError } from './tool-execution-errors.js'
import { WorkIdleError } from './work-idle.js'
import { isRootAllowanceExhausted } from './root-allowance-stop.js'
import type { ToolImageRef } from './tool-images.js'
import {
  countToolCall, noteWatchProgress, releaseToolCall, strongerNudge, type WatchReport,
} from './tool-loop-detection.js'
import { summarizeToolInput } from './tool-util.js'

export type ToolApprovalSuspension = {
  approvalId: string
  notice: AgentRunNotice
  toolName: string
}

export type ExecutedToolResult = {
  /** A replay refusal is not a receipt for the attempted replacement operation. */
  operationIdentityConflict?: true
  knowledgeDiscovery?: import('./discovery-continuation.js').KnowledgeDiscovery
  /** Technical root cap denied this effect before dispatch. Stop after closing the whole batch. */
  rootAllowanceExhausted?: true
  workerEvidence?: WorkerEvidenceReceipt
  /** Available originals are transient until the canonical context evidence wrapper commits and strips them. */
  originalOutputs?: string[]
  evidenceRef?: string
  acknowledgeDelivery?: () => void
  connectorUsage?: ConnectorUsage
  /** See `AgenticToolResult.correctable`: never counted by the circuit breaker. */
  correctable?: true
  deliveredToConversation?: boolean
  /** See `AgenticToolResult.imageRefs`. */
  imageRefs?: ToolImageRef[]
  inputSummary: string
  output: string
  pendingApproval?: ToolApprovalSuspension
  pendingInput?: AgentCardSuspension
  success: boolean
  toolCallId?: string
  toolCallRecordId?: string
  toolName?: string
  /** See `AgenticToolResult.watch`: read by the loop detector after the call. */
  watch?: WatchReport
}

// Both callbacks end with the provider's id for the call, which is what pairs
// one call's start with its end while other calls of the batch run beside it.
export type ToolBatchCallbacks = {
  onToolCallStart: (toolName: string, args: Record<string, unknown>, toolCallId: string) => Promise<void>
  onToolCallEnd: (
    toolName: string,
    args: Record<string, unknown>,
    result: string,
    durationMs: number,
    success: boolean,
    inputSummary: string,
    startedAt: Date,
    connectorUsage: ConnectorUsage | undefined,
    toolCallRecordId: string | undefined,
    toolCallId: string,
    outcome?: { correctable?: true },
  ) => Promise<string | void>
}

export type ExecuteToolFn = (
  toolName: string,
  args: Record<string, unknown>,
  toolCallId: string,
  /**
   * Aborted the moment the call is cut short: its own timeout, the idle limit,
   * or the person's Stop or Pause (`tool-call-guard.ts`). Optional because
   * executors that finish synchronously can ignore it, but any executor that
   * dials out must wire it to its request: the guard only wins the race, and
   * without the abort the in-flight request lives on — the socket stays held
   * against the worker's pool, and a mutating call the loop may retry can still
   * complete underneath it.
   */
  signal?: AbortSignal,
) => Promise<ExecutedToolResult>

export type PreparedToolExecution =
  | {
      kind: 'execute'
      // Optional: executors that finish synchronously ignore it; any executor
      // that dials out must wire it to its request (see ExecuteToolFn).
      execute: (signal?: AbortSignal) => Promise<ExecutedToolResult>
    }
  | {
      approval: ToolApprovalSuspension
      kind: 'suspend'
    }

/**
 * Authorize a call without dispatching it. A suspension is a batch barrier:
 * no prepared execution may run once a gate has been found.
 */
export type PrepareToolFn = (
  toolName: string,
  args: Record<string, unknown>,
  toolCallId: string,
) => Promise<PreparedToolExecution>

/** What an in-order call answers when the person stopped the run before it was sent. */
export const STOPPED_BEFORE_DISPATCH_OUTPUT = 'Not run: the person stopped this run before this call was sent.'

/** What an in-order call answers when the person wrote while it waited to be sent. */
export const STEERED_BEFORE_DISPATCH_OUTPUT = 'Not run: the person wrote while this call was queued. Their message '
  + 'follows; decide whether this call is still wanted and call it again if so.'

const recordIdOf = (error: unknown): string | undefined =>
  error instanceof Error && typeof (error as Error & { toolCallRecordId?: unknown }).toolCallRecordId === 'string'
    ? (error as Error & { toolCallRecordId: string }).toolCallRecordId
    : undefined

type RunnableToolCall = {
  index: number
  toolCall: ProviderToolCall
}

type PreparedToolCall = RunnableToolCall & {
  execute: (signal?: AbortSignal) => Promise<ExecutedToolResult>
}

export const executeToolBatch = async (input: {
  callbacks: ToolBatchCallbacks
  circuitBreaker: ToolCircuitBreaker
  /**
   * Tools dispatched one after another, in call order, rather than beside the
   * rest of the batch. Executor commands share their machine's one command
   * lane, and each one's expiry runs from the moment it is created, so a batch
   * that dispatched three at once spent its own TTLs queueing behind itself.
   */
  dispatchesInOrder?: (toolName: string, args: Record<string, unknown>) => boolean
  executeTool: ExecuteToolFn
  /**
   * The name a call is counted under by the circuit breaker and the loop
   * detector: the offered tool, with any provider namespace prefix
   * (`default.`, `functions.`) dropped, as the loop resolves it for dispatch.
   */
  normalizeToolName?: (toolName: string) => string
  prepareTool?: PrepareToolFn
  /** The run's loop-detection counts (`tool-loop-detection.ts`), mutated in call order. */
  signatureCounts: Map<string, number>
  /**
   * Asked before each in-order call is sent. A batch of executor calls runs
   * one after another, each allowed its command TTL, and the loop reads a
   * person's Stop only after the batch; without this a Stop behind five calls
   * waited out all five. A call already sent still runs to its end.
   */
  stopRequested?: () => Promise<boolean>
  /**
   * Asked after the Stop probe before each in-order call is sent: whether the
   * person the run works for wrote a steer it will take. The person's message
   * outranks queued work as Stop does: once one waits, that call and every
   * in-order call behind it answer `STEERED_BEFORE_DISPATCH_OUTPUT` instead of
   * being sent, and the loop-detection count each took is given back, so a
   * re-issue is its first attempt. A call already sent runs to its end; calls
   * dispatched beside the batch are all in flight already. A probe that cannot
   * read is no steer.
   */
  steeringWaiting?: () => Promise<boolean>
  /** Strong owner-state probe before queued dispatch. Failure cannot authorize an effect. */
  workSettled?: () => Promise<boolean>
  /**
   * The run-scoped control signal. Stop or Pause aborts every call in flight
   * within the watch's second; each answers `INTERRUPTED_CALL_OUTPUT`, which the
   * circuit breaker never counts, and the loop's boundary checks end the run.
   */
  runSignal?: AbortSignal
  /** The idle limit for a call with no deadline of its own; undefined lets it run until it ends. */
  idleLimitMs?: number
  toolCalls: ProviderToolCall[]
  /** The error a timed-out call answers with; given the provider's call id. */
  toolTimeoutError?: (toolName: string, toolCallId: string, args: Record<string, unknown>) => Error | null
  /** Each tool's own deadline, which wins over the idle limit; undefined when it has none. */
  toolTimeoutMsFor?: (toolName: string, args: Record<string, unknown>) => number | undefined
}): Promise<{
  deliveredToConversation: boolean
  /** What to tell the model when a call was refused as a loop; null when none was. */
  loopNudge: string | null
  pendingApproval: ToolApprovalSuspension | null
  pendingInput: AgentCardSuspension | null
  rootAllowanceExhausted?: boolean
  results: ExecutedToolResult[]
  toolMs: number
}> => {
  let loopNudge: string | null = null
  let toolMs = 0
  const resultSlots: Array<ExecutedToolResult | undefined> = []
  const runnable: RunnableToolCall[] = []
  const countedName = (toolCall: ProviderToolCall): string =>
    input.normalizeToolName?.(toolCall.toolName) ?? toolCall.toolName

  for (const [index, toolCall] of input.toolCalls.entries()) {
    const loop = countToolCall(input.signatureCounts, countedName(toolCall), toolCall.arguments)
    if (loop) {
      loopNudge = strongerNudge(loopNudge, loop)
      resultSlots[index] = {
        inputSummary: summarizeToolInput(toolCall.arguments),
        output: loop.output,
        success: false,
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
      }
      continue
    }
    const breakerKey = circuitBreakerKey(countedName(toolCall), toolCall.arguments)
    if (input.circuitBreaker.isTripped(breakerKey)) {
      resultSlots[index] = {
        inputSummary: summarizeToolInput(toolCall.arguments),
        output: input.circuitBreaker.trippedErrorMessage(breakerKey),
        success: false,
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
      }
      continue
    }

    runnable.push({ index, toolCall })
  }

  const prepared: PreparedToolCall[] = []
  for (const call of runnable) {
    let preparation: PreparedToolExecution
    try {
      preparation = input.prepareTool
        ? await input.prepareTool(call.toolCall.toolName, call.toolCall.arguments, call.toolCall.toolCallId)
        : {
          kind: 'execute',
          execute: (signal) => input.executeTool(
            call.toolCall.toolName,
            call.toolCall.arguments,
            call.toolCall.toolCallId,
            signal,
          ),
        }
    } catch (error) {
      preparation = {
        kind: 'execute',
        execute: async () => { throw error },
      }
    }

    if (preparation.kind === 'suspend') {
      resultSlots[call.index] = {
        inputSummary: summarizeToolInput(call.toolCall.arguments),
        output: 'Tool execution is waiting for human approval.',
        pendingApproval: preparation.approval,
        success: false,
        toolCallId: call.toolCall.toolCallId,
        toolName: call.toolCall.toolName,
      }
      return {
        deliveredToConversation: false,
        loopNudge,
        pendingApproval: preparation.approval,
        pendingInput: null,
        results: resultSlots.filter((result): result is ExecutedToolResult => result !== undefined),
        toolMs,
      }
    }
    prepared.push({ ...call, execute: preparation.execute })
  }

  const runPrepared = async ({ execute, toolCall }: PreparedToolCall): Promise<ExecutedToolResult> => {
    const timeoutMs = input.toolTimeoutMsFor?.(toolCall.toolName, toolCall.arguments)
    const breakerKey = circuitBreakerKey(countedName(toolCall), toolCall.arguments)
    await input.callbacks.onToolCallStart(toolCall.toolName, toolCall.arguments, toolCall.toolCallId)
    const startedAt = new Date()
    try {
      // The call's own deadline wins where it has one; otherwise it lives as
      // long as it shows signs of life. Either way the guard aborts the call's
      // signal, so a stalled execution is cancelled rather than merely
      // out-raced: orphaned sockets accumulate against the worker's pool
      // through a provider brownout, and a retried mutating call can complete
      // twice.
      const result = await guardToolCall({
        ...(input.runSignal ? { runSignal: input.runSignal } : {}),
        ...(timeoutMs !== undefined ? { timeoutMs } : input.idleLimitMs !== undefined
          ? { idleLimitMs: input.idleLimitMs } : {}),
        subject: countedName(toolCall),
        timeoutError: () => input.toolTimeoutError?.(toolCall.toolName, toolCall.toolCallId, toolCall.arguments)
          ?? new Error(`${toolCall.toolName} timed out after ${timeoutMs}ms`),
      }, execute)
      const durationMs = Date.now() - startedAt.getTime()
      toolMs += durationMs
      // A correctable failure says nothing about whether the tool works, so
      // it neither counts toward the breaker nor clears what is counted.
      if (!result.pendingApproval) {
        if (result.success) {
          input.circuitBreaker.recordSuccess(breakerKey)
        } else if (!result.correctable) {
          input.circuitBreaker.recordError(breakerKey)
        }
      }
      // A wait says, once it ran, whether what it watched moved and why it
      // stopped; a replayed result says nothing and counts for nothing.
      if (result.watch !== undefined) {
        const stalled = noteWatchProgress(
          input.signatureCounts, countedName(toolCall), toolCall.arguments, result.watch,
        )
        if (stalled) loopNudge = strongerNudge(loopNudge, stalled)
      }
      const recordedId = await input.callbacks.onToolCallEnd(
        toolCall.toolName,
        toolCall.arguments,
        result.output,
        durationMs,
        result.success,
        result.inputSummary,
        startedAt,
        result.connectorUsage,
        result.toolCallRecordId,
        toolCall.toolCallId,
        { ...(result.correctable ? { correctable: true } : {}) },
      )
      return { ...result, toolCallId: toolCall.toolCallId, toolName: toolCall.toolName,
        ...(typeof recordedId === 'string' ? { toolCallRecordId: recordedId } : {}) }
    } catch (error) {
      // The person's Stop or Pause, whatever the call threw on its way out: an
      // answer that says so, never an error, a timeout or a breaker count.
      const interruption = runInterruptionOf(input.runSignal, error)
      const idle = !interruption && error instanceof WorkIdleError
      const fatal = !interruption && isFatalToolExecutionError(error)
      const rootAllowanceExhausted = !interruption && isRootAllowanceExhausted(error)
      const output = interruption ? INTERRUPTED_CALL_OUTPUT[interruption.kind]
        : fatal ? 'Tool execution could not be confirmed; retrying safely.'
          : error instanceof Error ? error.message : 'Tool execution failed'
      if (!interruption && !rootAllowanceExhausted) input.circuitBreaker.recordError(breakerKey)
      const durationMs = Date.now() - startedAt.getTime()
      toolMs += durationMs
      try {
        await input.callbacks.onToolCallEnd(
          toolCall.toolName,
          toolCall.arguments,
          output,
          durationMs,
          false,
          summarizeToolInput(toolCall.arguments),
          startedAt,
          undefined,
          // An executor dispatch opened its ToolCall row before the command
          // existed; the error that names it (an interrupted call asks for the
          // one its deadline would have raised) ends that row, never a second.
          recordIdOf(interruption
            ? input.toolTimeoutError?.(toolCall.toolName, toolCall.toolCallId, toolCall.arguments) : error),
          toolCall.toolCallId,
        )
      } catch (callbackError) {
        if (!fatal) throw callbackError
      }
      // An idle cut-off ends the run with the notice that names the tool.
      if (fatal || idle) throw error
      return {
        inputSummary: summarizeToolInput(toolCall.arguments),
        output,
        ...(rootAllowanceExhausted ? { rootAllowanceExhausted: true as const } : {}),
        success: false,
        toolCallId: toolCall.toolCallId,
        toolName: toolCall.toolName,
      }
    }
  }

  // Only a fatal error, an idle cut-off or a failed callback rejects
  // `runPrepared`, and each one throws this batch. The in-order calls behind it
  // are then never dispatched: `then` passes the rejection along without
  // running them, and a replay dispatches them afresh because nothing ever
  // claimed them.
  //
  // A Stop requested while they wait turns each unsent one into a stopped
  // answer; a probe that cannot read the flag is no Stop.
  const stoppedBeforeDispatch = ({ toolCall }: PreparedToolCall): ExecutedToolResult => ({
    inputSummary: summarizeToolInput(toolCall.arguments),
    output: STOPPED_BEFORE_DISPATCH_OUTPUT,
    success: false,
    toolCallId: toolCall.toolCallId,
    toolName: toolCall.toolName,
  })
  let inOrder: Promise<unknown> = Promise.resolve()
  let steered = false
  const deferredForSteer = (call: PreparedToolCall): ExecutedToolResult => {
    releaseToolCall(input.signatureCounts, countedName(call.toolCall), call.toolCall.arguments)
    return { ...stoppedBeforeDispatch(call), output: STEERED_BEFORE_DISPATCH_OUTPUT }
  }
  const settled = await Promise.allSettled(prepared.map((call) => {
    if (!input.dispatchesInOrder?.(call.toolCall.toolName, call.toolCall.arguments)) return runPrepared(call)
    const queued = inOrder.then(async () => {
      if (await input.stopRequested?.().catch(() => false)) return stoppedBeforeDispatch(call)
      if (steered || await input.steeringWaiting?.().catch(() => false)) {
        steered = true
        return deferredForSteer(call)
      }
      if (await input.workSettled?.()) return { ...stoppedBeforeDispatch(call),
        output: 'This call was not dispatched because the assigned work is already settled.' }
      return runPrepared(call)
    })
    inOrder = queued
    return queued
  }))

  const fatalRejection = settled.find(
    (result): result is PromiseRejectedResult =>
      result.status === 'rejected' && isFatalToolExecutionError(result.reason),
  )
  if (fatalRejection) throw fatalRejection.reason

  const rejection = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected')
  if (rejection) throw rejection.reason

  for (const [index, result] of settled.entries()) {
    if (result.status === 'fulfilled') {
      resultSlots[prepared[index]!.index] = result.value
    }
  }
  const results = resultSlots.filter((result): result is ExecutedToolResult => result !== undefined)
  const pending = results.find((result) => result.pendingApproval)?.pendingApproval ?? null
  const pendingInput = results.find((result) => result.pendingInput)?.pendingInput ?? null
  return {
    deliveredToConversation: results.some((result) => result.deliveredToConversation === true),
    loopNudge,
    pendingApproval: pending,
    pendingInput,
    rootAllowanceExhausted: results.some((result) => result.rootAllowanceExhausted === true),
    results,
    toolMs,
  }
}
