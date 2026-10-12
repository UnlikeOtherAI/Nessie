import type { AgentRunNotice } from '@nessie/schemas'
import type { ConnectorUsage, ProviderToolCall } from '@nessie/runtime'
import type { AgentCardSuspension, WorkerEvidenceReceipt } from './tool-types.js'
export type { AgentCardSuspension } from './tool-types.js'
import { circuitBreakerKey, ToolCircuitBreaker } from './circuit-breaker.js'
import { isFatalToolExecutionError } from './tool-execution-errors.js'
import { isRootAllowanceExhausted } from './root-allowance-stop.js'
import type { ToolImageRef } from './tool-images.js'
import { countToolCall, noteWatchProgress, strongerNudge, type WatchReport } from './tool-loop-detection.js'
import { summarizeToolInput } from './tool-util.js'

export type ToolApprovalSuspension = {
  approvalId: string
  notice: AgentRunNotice
  toolName: string
}

export type ExecutedToolResult = {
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
  ) => Promise<void>
}

export type ExecuteToolFn = (
  toolName: string,
  args: Record<string, unknown>,
  toolCallId: string,
  /**
   * Aborted the moment the batch's per-call timeout fires. Optional because
   * executors that finish synchronously can ignore it, but any executor that
   * dials out must wire it to its request: the timeout arm only wins the
   * race, and without the abort the in-flight request lives on — the loop
   * reports a timeout while the socket stays held against the worker's pool,
   * and a mutating call the loop may retry can still complete underneath it.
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

const DEFAULT_TOOL_TIMEOUT_MS = undefined

/** What an in-order call answers when the person stopped the run before it was sent. */
export const STOPPED_BEFORE_DISPATCH_OUTPUT = 'Not run: the person stopped this run before this call was sent.'

const withTimeout = async <T>(
  promise: Promise<T>,
  timeoutMs: number | undefined,
  label: string,
  timeoutError?: () => Error | null,
  onTimeout?: () => void,
): Promise<T> => {
  if (timeoutMs === undefined) return promise
  let timer: ReturnType<typeof setTimeout>
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => {
        // Settle the race with the timeout verdict FIRST: an executor that
        // fails synchronously on abort would otherwise win the race with its
        // own abort error, and the loop would record "aborted" rather than
        // the timeout it actually enforced.
        reject(timeoutError?.() ?? new Error(`${label} timed out after ${timeoutMs}ms`))
        // Then tell the losing promise, so its in-flight request is torn
        // down instead of living on against the worker's socket pool.
        onTimeout?.()
      },
      timeoutMs,
    )
  })
  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    clearTimeout(timer!)
  }
}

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
  /** Strong owner-state probe before queued dispatch. Failure cannot authorize an effect. */
  workSettled?: () => Promise<boolean>
  toolCalls: ProviderToolCall[]
  /** The error a timed-out call answers with; given the provider's call id. */
  toolTimeoutError?: (toolName: string, toolCallId: string, args: Record<string, unknown>) => Error | null
  /** Each tool's own timeout; undefined keeps the batch default. */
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
    const timeoutMs = input.toolTimeoutMsFor?.(toolCall.toolName, toolCall.arguments) ?? DEFAULT_TOOL_TIMEOUT_MS
    const breakerKey = circuitBreakerKey(countedName(toolCall), toolCall.arguments)
    await input.callbacks.onToolCallStart(toolCall.toolName, toolCall.arguments, toolCall.toolCallId)
    const startedAt = new Date()
    // One controller per call: the timeout arm aborts it, so a stalled
    // execution is cancelled rather than merely out-raced. A bare
    // `Promise.race` rejection leaves the losing promise running — orphaned
    // sockets accumulate against the worker's pool through a provider
    // brownout, and a retried mutating call can complete twice.
    const controller = new AbortController()
    try {
      const result = await withTimeout(
        execute(controller.signal),
        timeoutMs,
        toolCall.toolName,
        () => input.toolTimeoutError?.(toolCall.toolName, toolCall.toolCallId, toolCall.arguments) ?? null,
        () => controller.abort(),
      )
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
      await input.callbacks.onToolCallEnd(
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
      )
      return { ...result, toolCallId: toolCall.toolCallId, toolName: toolCall.toolName }
    } catch (error) {
      const fatal = isFatalToolExecutionError(error)
      const rootAllowanceExhausted = isRootAllowanceExhausted(error)
      const output = fatal
        ? 'Tool execution could not be confirmed; retrying safely.'
        : error instanceof Error ? error.message : 'Tool execution failed'
      if (!rootAllowanceExhausted) input.circuitBreaker.recordError(breakerKey)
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
          error instanceof Error && typeof (error as Error & { toolCallRecordId?: unknown }).toolCallRecordId === 'string'
            ? (error as Error & { toolCallRecordId: string }).toolCallRecordId
            : undefined,
          toolCall.toolCallId,
        )
      } catch (callbackError) {
        if (!fatal) throw callbackError
      }
      if (fatal) throw error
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

  // Only a fatal error or a failed callback rejects `runPrepared`, and either
  // one throws this batch. The in-order calls behind it are then never
  // dispatched: `then` passes the rejection along without running them, and a
  // replay dispatches them afresh because nothing ever claimed them.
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
  const settled = await Promise.allSettled(prepared.map((call) => {
    if (!input.dispatchesInOrder?.(call.toolCall.toolName, call.toolCall.arguments)) return runPrepared(call)
    const queued = inOrder.then(async () => {
      if (await input.stopRequested?.().catch(() => false)) return stoppedBeforeDispatch(call)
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
