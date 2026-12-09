import { KB_DOCUMENT_COMPOSE_TOOL_ID, type ProviderMessage, type ToolSchemaDescriptor,
  type InferenceResult, type JsonObjectResponseFormat, type RunDecisionEvaluator } from '@nessie/runtime'
import type { WorkerModelSnapshot } from '@nessie/schemas'
import type { DelegateToolResultCapture } from '../delegate.js'
import type { LowCostHelperWork } from '../tool-types.js'
import type { PrepareProviderMessages } from '../inference.js'

export type RunUtilityOptions = {
  /** Structural child attribution for root reservations, never model-supplied authority. */
  child?: true
  /**
   * The messages extend the latest main turn's: send them on the run's own
   * model through that turn's image step, so the shared prefix reaches the
   * provider exactly as the main turn sent it.
   */
  continuesMainCall?: true
  /** Output ceiling where the lane can set one; a personal subscription keeps its natural capacity. */
  maxOutputTokens?: number
  responseFormat?: JsonObjectResponseFormat
  /** Optional verdicts may return no text; the physical invocation and usage still settle normally. */
  allowEmptySuccess?: true
  toolResults?: DelegateToolResultCapture[]
  signal?: AbortSignal
  utilityPurpose?: 'utility' | 'follow_up_review' | 'reviewer'
  /** Non-content diagnostics, computed before the first durable usage write. */
  invocationMetadata?: (outputText: string) => Record<string, unknown>
}

export const hasDocumentComposeTool = (tools: ToolSchemaDescriptor[]): boolean =>
  tools.some((tool) => tool.toolName === KB_DOCUMENT_COMPOSE_TOOL_ID)

export type ConversationalInferenceResult = InferenceResult & { notificationSummary?: string }

/**
 * How this run calls the model. One construction point for every inference the
 * run makes â€” the main turn, delegate sub-agents, compaction and checkpoint
 * notes â€” so all of them carry identical routing, credentials, and signed
 * attribution. Only the model id and the streaming callbacks differ.
 */
export type RunInference = {
  /**
   * The helper builtin tools call (document research, app vetting): the
   * organisation's Low tier, or the run's own model on a person's own lane.
   * `work` labels each invocation.
   */
  lowCostHelper?: {
    configured: boolean
    run: (work: LowCostHelperWork, messages: ProviderMessage[], options?: RunUtilityOptions) => Promise<InferenceResult>
  }
  /** The lane every call of this run takes; the completion review's form follows it. */
  lane: WorkerModelSnapshot['lane']
  /**
   * The window of the model `runUtility` calls (the Low tier, or the run's own
   * model): a condensation bounds its note prompt to it.
   */
  utilityContextWindowTokens?: number
  workerModelSnapshot: WorkerModelSnapshot
  /** True when the current main turn already streamed text to the thread. */
  consumeStreamedFlag: () => boolean
  runMain: (
    messages: ProviderMessage[],
    tools: ToolSchemaDescriptor[],
    options?: {
      maxOutputTokens?: number
      /** Run once the call's model is known; see `PrepareProviderMessages`. */
      prepareMessages?: PrepareProviderMessages
      notificationSummary?: boolean
      stream?: boolean
      signal?: AbortSignal
    },
  ) => Promise<ConversationalInferenceResult>
  /**
   * Silent, non-streaming inference on the pinned utility model (falling back
   * to the run's own model). Used by sub-agents and by the note calls.
   */
  runUtility: (
    messages: ProviderMessage[],
    tools: ToolSchemaDescriptor[],
    options?: RunUtilityOptions,
  ) => Promise<InferenceResult>
  /** Task workers preserve this run's admitted route, model, effort and principal. */
  runWorker: (
    messages: ProviderMessage[], tools: ToolSchemaDescriptor[], options?: RunUtilityOptions,
  ) => Promise<InferenceResult>
  /**
   * Jev, for the utility judgements it can answer first. Null when the
   * installation has no Ledger route, and for a run on a personal subscription
   * or a local model: those runs' evidence stays in their own lane.
   */
  decide: RunDecisionEvaluator | null
}
