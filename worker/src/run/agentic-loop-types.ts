import type {
  InvocationRecord,
  ProviderMessage,
  ProviderToolCall,
  ToolSchemaDescriptor,
  ToolCatalogSnapshot,
} from '@nessie/runtime'
import type { BudgetExhaustionReason, BudgetLimits } from './loop-budget.js'
import type { ConversationalInferenceResult } from './execute/run-inference-contract.js'
import type { LoopResumeState } from './loop-resume.js'
import type { ConversationWatermark } from './execute/conversation-watermark.js'
import type { ContextPlan } from './context-window.js'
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
  notificationSummary?: string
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
  incompleteReason?: 'empty_provider_response' | 'provider_output_limit' | null
  pendingApproval?: ToolApprovalSuspension | null
  pendingInput?: AgentCardSuspension | null
  /** Cooperative cancellation keeps any partial answer without a budget stop. */
  cancelled: boolean
  /** A person paused the run at a settled boundary; the caller checkpoints it. */
  paused?: boolean
  /** The run paused itself: condensations passed with no new saved work (`loop-context-pressure.ts`). */
  pauseReason?: 'no_progress'
  /** The prepared calls ran and all succeeded, so the model was never asked. */
  preparedCompleted?: boolean
  woundDown: boolean
  invocations: InvocationRecord[]
}

/**
 * What reaches a run while it works (`execute/run-arrivals.ts`): the steers of
 * the person it works for, and every new message in its conversation, read at
 * the loop's boundaries and appended to the transcript it is working from.
 */
export type LoopArrivals = {
  /**
   * Take what arrived. `stateWith` is this boundary's crash state with the
   * new turns appended: the deliverer writes it, with the watermark past what
   * it read, in the transaction that takes them, so the turns are either
   * durable in the transcript or read again later.
   */
  deliver: (stateWith: (turns: ProviderMessage[]) => LoopResumeState) => Promise<ProviderMessage[]>
  /**
   * Whether a steer the run would take is waiting, asked before each of a
   * batch's queued calls. Absent for a run that takes no steers.
   */
  steeringWaiting?: () => Promise<boolean>
  /** How far the run has read its conversation, carried by every crash checkpoint. */
  watermark: () => ConversationWatermark | null
}

export type AgenticLoopInput = {
  budget: BudgetLimits
  cacheReadWeight?: number
  callbacks: LoopCallbacks
  checkCancelled?: () => Promise<boolean>
  /** Read at the cancel probe's boundaries; a cancel requested as well wins. */
  checkPaused?: () => Promise<boolean>
  /** An explicit work owner settled this physical turn; retain work without a cancel or budget stop. */
  checkWorkSettled?: (boundary?: 'effects') => Promise<boolean>
  /** Throws once another executor has taken this run over; read at each iteration top. */
  assertRunHeld?: () => void
  /** What reaches the run while it works, taken at the iteration top and after a settled batch. */
  arrivals?: LoopArrivals
  contextController?: {
    prepare: (messages: ProviderMessage[]) => Promise<ProviderMessage[]>
    /** Close already-admitted work without replacing its pinned specification after an amendment. */
    captureTerminal?: (messages: ProviderMessage[]) => Promise<ProviderMessage[]>
    maintain: (messages: ProviderMessage[], targetTokens: number) => Promise<ProviderMessage[]>
    /** The run's work log and plan, kept beside the condensation note (`execute/run-work-state.ts`). */
    workLog?: {
      /** Condensations in a row with no write and no new target. */
      emptyCondensations: () => number
      /** The run pauses for no progress; a person's continuation starts the count again. */
      markStalled: () => Promise<void>
      reviewEvidence: () => import('./discovery-continuation.js').DiscoveryReviewEvidence
    }
  }
  compactContext?: (input: {
    messages: ProviderMessage[]
    targetTokens: number
  }) => Promise<ProviderMessage[] | null>
  /** Model-window plan; the loop compacts before retained context crowds out output. */
  contextPlan?: ContextPlan
  /** Rebuild the plan from the exact descriptor snapshot sent to inference. */
  contextPlanForTools?: (schemaTokens: number) => ContextPlan
    getToolSnapshot?: () => ToolCatalogSnapshot
    getLocalProgramSources?: () => Array<{ server: string; executorId?: string }>
  /**
   * Write the persisted tool_call id beneath each successful result. Only a run
   * that answers through worker_report cites it; for every other run it is noise.
   */
  toolCallReceipts?: boolean
  /** Tools a batch dispatches one after another; see `executeToolBatch`. */
  dispatchesInOrder?: (toolName: string, args: Record<string, unknown>) => boolean
  executeTool: ExecuteToolFn
  /** The offered name a call is counted under; see `executeToolBatch`. */
  normalizeToolName?: (toolName: string) => string
  prepareTool?: PrepareToolFn
  initialMessages: ProviderMessage[]
  invocationSink?: InvocationRecord[]
  /**
   * `messages` are the ones the reviewed main call was given; `tools` are the
   * descriptors it carried, which the loop's call site always supplies.
   */
  reviewCompletion?: (
    messages: ProviderMessage[], outputText: string,
    options?: Pick<CompletionReviewOptions, 'malformedOutput' | 'malformedIssues'> & { tools?: ToolSchemaDescriptor[] },
  ) => Promise<FollowUpDecision>
  /** Called only after knowledge discovery stalls, on the concrete proposed batch. */
  reviewDiscovery?: (
    messages: ProviderMessage[], evidence: import('./discovery-continuation.js').DiscoveryReviewEvidence,
  ) => Promise<import('./discovery-continuation.js').DiscoveryVerdict | null>
  runInference: (
    messages: ProviderMessage[],
    captured?: { toolResults: ExecutedToolResult[] },
    options?: { maxOutputTokens?: number; noTools?: boolean },
    snapshot?: ToolCatalogSnapshot,
  ) => Promise<ConversationalInferenceResult>
  toolTimeoutError?: (toolName: string, toolCallId: string, args: Record<string, unknown>) => Error | null
  /** A tool's own deadline; undefined runs the call under `budget.toolIdleLimitMs` instead. */
  toolTimeoutMsFor?: (toolName: string, args: Record<string, unknown>) => number | undefined
  tools: ToolSchemaDescriptor[]
  windDownInstruction?: string
  /** Given to the model once, before its first new turn, when this run was taken over in place. */
  resumeInstruction?: string
  onWindDown?: () => void
  drainSignal?: AbortSignal
  /**
   * The run-scoped control signal (`execute/run-control.ts`): aborted the moment
   * the person presses Stop or Pause, so the call or inference in flight ends
   * now; the boundary checks then decide the exit.
   */
  runSignal?: AbortSignal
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
