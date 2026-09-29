import type {
  InferenceResult,
  InvocationRecord,
  ProviderMessage,
  ProviderToolCall,
  ToolSchemaDescriptor,
  ToolCatalogSnapshot,
} from '@nessie/runtime'
import type { BudgetExhaustionReason, BudgetLimits } from './loop-budget.js'
import type { LoopResumeState } from './loop-resume.js'
import type { ContextPlan, ContextThresholds } from '@deep/agent'

/**
 * The plan the loop runs on: deep.agent's full plan, or — for a caller that
 * pins its own three numbers — the thresholds alone, which reserve nothing
 * for the answer.
 */
export type RunContextPlan = ContextThresholds & Partial<ContextPlan>
import type { CompletionReviewOptions, FollowUpDecision } from './follow-up-review.js'
import type {
  AgentCardSuspension,
  ExecuteToolFn,
  ExecutedToolResult,
  PrepareToolFn,
  ToolApprovalSuspension,
  ToolBatchCallbacks,
} from './tool-batch.js'

export type LoopCallbacks = ToolBatchCallbacks & {
  onIterationStart: (iteration: number) => Promise<void>
  onTextDelta: (delta: string) => Promise<void>
  onBudgetExhausted: (reason: BudgetExhaustionReason) => Promise<void>
  /** Offered only at transcript-consistent boundaries for durable crash resume. */
  onCheckpoint?: (state: LoopResumeState) => Promise<void>
}

export type LoopResult = {
  finalText: string
  iterations: number
  /** Transcript retained for the model-authored budget checkpoint. */
  messages: ProviderMessage[]
  toolCallsUsed: number
  toolMs: number
  totalCostCents: number
  wallclockMs: number
  totalTokensUsed: number
  /** Input + output + discounted cache reads: every token verdict uses this. */
  effectiveTokensUsed: number
  cacheReadTokens: number
  exhaustedBudget: BudgetExhaustionReason | null
  /** A provider success remained empty after the loop's bounded recovery. */
  incompleteReason?: 'empty_provider_response' | 'provider_output_limit' | 'follow_up_limit' | null
  pendingApproval?: ToolApprovalSuspension | null
  pendingInput?: AgentCardSuspension | null
  /** Cooperative cancellation keeps any partial answer without a budget stop. */
  cancelled: boolean
  /** The prepared calls ran and all succeeded, so the model was never asked. */
  preparedCompleted?: boolean
  woundDown: boolean
  invocations: InvocationRecord[]
}

export type AgenticLoopInput = {
  budget: BudgetLimits
  cacheReadWeight?: number
  callbacks: LoopCallbacks
  checkCancelled?: () => Promise<boolean>
  checkBudgetBlocked?: () => Promise<boolean>
  compactContext?: (input: {
    messages: ProviderMessage[]
    targetTokens: number
  }) => Promise<ProviderMessage[] | null>
  /** Model-window plan; the loop compacts before retained context crowds out output. */
  contextPlan?: RunContextPlan
  /**
   * Rebuild the plan from the exact descriptor snapshot sent to inference,
   * and from the window the model's connector discovered once a call has
   * reported one (Kimi's `maxInputTokens`; the table until then).
   */
  contextPlanForTools?: (schemaTokens: number, windowTokens?: number) => RunContextPlan
  /**
   * The messages whose last block is a cache breakpoint, as the prompt layout
   * placed them (the anchor, the end of the cross-run prefix). Held by
   * identity, so a block inserted after the anchor or a compaction that keeps
   * a message in place does not move the mark; a message the transcript no
   * longer holds is simply not marked.
   */
  cacheMarkers?: ProviderMessage[]
    getToolSnapshot?: () => ToolCatalogSnapshot
    getLocalProgramSources?: () => Array<{ server: string; executorId?: string }>
  /** Tools a batch dispatches one after another; see `executeToolBatch`. */
  dispatchesInOrder?: (toolName: string) => boolean
  executeTool: ExecuteToolFn
  /** The offered name a call is counted under; see `executeToolBatch`. */
  normalizeToolName?: (toolName: string) => string
  prepareTool?: PrepareToolFn
  initialMessages: ProviderMessage[]
  invocationSink?: InvocationRecord[]
  reviewCompletion?: (
    messages: ProviderMessage[], outputText: string, options?: CompletionReviewOptions,
  ) => Promise<FollowUpDecision>
  runInference: (
    messages: ProviderMessage[],
    captured?: { toolResults: ExecutedToolResult[] },
    options?: {
      /** Indexes into `messages` whose last block is a cache breakpoint (see `cacheMarkers`). */
      cacheBreakpoints?: number[]
      maxOutputTokens?: number
      noTools?: boolean
      /** The model's discovered limits, once the call's connector has said. */
      onModelCapabilities?: (capabilities: { maxInputTokens?: number; maxOutputTokens?: number }) => void
    },
    snapshot?: ToolCatalogSnapshot,
  ) => Promise<InferenceResult>
  toolTimeoutError?: (toolName: string, toolCallId: string) => Error | null
  /** A tool's own timeout; undefined keeps `budget.toolTimeoutMs`. */
  toolTimeoutMsFor?: (toolName: string) => number | undefined
  tools: ToolSchemaDescriptor[]
  windDownInstruction?: string
  onWindDown?: () => void
  drainSignal?: AbortSignal
  /** Machine checkpoint from the same run; restored calls are never re-dispatched. */
  resume?: LoopResumeState
  /**
   * Calls to run before the first inference, as if the model had asked for
   * them: a pressed card button's prepared call. Ignored on `resume`, whose
   * checkpoint already holds them.
   */
  preparedToolCalls?: ProviderToolCall[]
  /**
   * Whether the prepared calls' results show their operations done. Absent or
   * false hands the turn to the model with the results: a tool that returned
   * at all counts as successful, refusal included.
   */
  confirmPrepared?: (calls: ProviderToolCall[], results: ExecutedToolResult[]) => Promise<boolean>
  maxOutputTokens?: number
}
