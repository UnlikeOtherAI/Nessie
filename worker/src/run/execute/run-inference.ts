import { loadConfig } from '@nessie/config'
import {
  attributionFromActorContext,
  EMPTY_TOOL_CATALOG_SNAPSHOT,
  type InferenceResult,
  type JevLane,
  type JsonObjectResponseFormat,
  type InvocationRecord,
  type ProviderMessage,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'
import {
  parseRunId,
  reasoningEffortForAgentEffort,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import { KB_DOCUMENT_COMPOSE_TOOL_ID } from '@nessie/runtime'
import type { DelegateToolResultCapture } from '../delegate.js'
import { buildDirectRoute, runInferenceGraph, type PrepareProviderMessages } from '../inference.js'
import {
  startCancellationPoll,
} from './document-cancel-poll.js'
import { createProviderRequestHeadersResolver } from '../inference-identity.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import type { UtilityModel } from './utility-model.js'
import { meterDelegationInference } from '../delegation/inference.js'
import { assertOutcomeJobInferencePrice } from '../delegation/budget.js'
import type { BudgetModelOverride, ExecutionDependencies, RunContext } from './types.js'
import type { RunSubscriptionBinding } from './subscription-binding.js'
import { runReplyIsRestricted } from './agent-message.js'
import { createStreamRedactor } from './stream-redaction.js'
import { dispatchLocalInference } from './local-inference-dispatch.js'
import type { RunLocalInferenceBinding } from './local-inference-binding.js'
import {
  coverGeneratedUtilityInput,
  finalizeProvenancedProviderInput,
} from './provenanced-provider-input.js'

const runtimeModelConfig = loadConfig().model

export type RunUtilityOptions = {
  responseFormat?: JsonObjectResponseFormat
  toolResults?: DelegateToolResultCapture[]
  signal?: AbortSignal
  utilityPurpose?: 'follow_up_review' | 'reviewer'
  /** Non-content diagnostics, computed before the first durable usage write. */
  invocationMetadata?: (outputText: string) => Record<string, unknown>
}

export const hasDocumentComposeTool = (tools: ToolSchemaDescriptor[]): boolean =>
  tools.some((tool) => tool.toolName === KB_DOCUMENT_COMPOSE_TOOL_ID)

/**
 * How this run calls the model. One construction point for every inference the
 * run makes — the main turn, delegate sub-agents, compaction and checkpoint
 * notes — so all of them carry identical routing, credentials, and signed
 * attribution. Only the model id and the streaming callbacks differ.
 */
export type RunInference = {
  /** True when the current main turn already streamed text to the thread. */
  consumeStreamedFlag: () => boolean
  runMain: (
    messages: ProviderMessage[],
    tools: ToolSchemaDescriptor[],
    options?: {
      /** The layout's breakpoints, as indexes into `messages`; the connector renders them per shape. */
      cacheBreakpoints?: number[]
      maxOutputTokens?: number
      /** The model's discovered limits, once its connector has said. */
      onModelCapabilities?: (capabilities: { maxInputTokens?: number; maxOutputTokens?: number }) => void
      /** Run once the call's model is known; see `PrepareProviderMessages`. */
      prepareMessages?: PrepareProviderMessages
      stream?: boolean
      signal?: AbortSignal
    },
  ) => Promise<InferenceResult>
  /**
   * Silent, non-streaming inference on the pinned utility model (falling back
   * to the run's own model). Used by sub-agents and by the note calls.
   */
  runUtility: (
    messages: ProviderMessage[],
    tools: ToolSchemaDescriptor[],
    options?: RunUtilityOptions,
  ) => Promise<InferenceResult>
  /**
   * Jev as this run may reach it — the installation's client under the run's
   * attribution, with no component baked in: each caller stamps its own
   * through `createJevDecider` (docs/standards/jev-decisions.md). Null when
   * the installation has no Ledger route, and for a run on a personal
   * subscription or a local model: those runs' evidence stays in their own lane.
   */
  jevLane: JevLane
}

export const createRunInference = (
  deps: ExecutionDependencies,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>,
  context: RunContext,
  options: {
    budgetModelOverride: BudgetModelOverride | null
    // Durable thought log for the main turn: the recorder persists each
    // coalesced reasoning chunk and publishes the matching `stream.reasoning`
    // event with that chunk's id (one publish per flush, never per token).
    // Utility calls (sub-agents, compaction, checkpoint notes) stay silent.
    /**
     * The run's pinned personal-subscription lane, or null for the ordinary
     * Ledger route. Every call this factory makes — main turn, delegates,
     * compaction, checkpoint notes — carries the same binding, so a run never
     * mixes a person's plan with the organization's credits.
     */
    subscription: RunSubscriptionBinding | null
    local?: { binding: RunLocalInferenceBinding; runFence: string } | null
    thinkingRecorder: ThinkingRecorder
    utilityModel: UtilityModel | null
  },
): RunInference => {
  let currentTurnStreamed = false
  const reasoningEffort = reasoningEffortForAgentEffort(context.agent.effort)
  const attribution = attributionFromActorContext(payload.actorContext, {
    agentId: context.agent.id,
    agentKind: context.agent.agentKind,
    runId: context.run.id,
  })
  const requestHeadersForProvider = createProviderRequestHeadersResolver({
    attribution,
    ledgerIdentity: deps.ledgerIdentity,
  })
  const decisionClient = options.subscription || options.local ? undefined : deps.decisionClient

  const runModel = {
    model: options.budgetModelOverride?.model ?? context.agent.model,
    provider: options.budgetModelOverride?.provider ?? context.agent.provider,
  }

  const unmeteredCall = async (
    messages: ProviderMessage[],
    tools: ToolSchemaDescriptor[],
    agentModel: { model: string | null; provider: string | null },
    allowEmptySuccess: boolean,
    streaming: boolean,
    maxOutputTokens?: number,
    signal?: AbortSignal,
    prepareMessages?: PrepareProviderMessages,
    responseFormat?: JsonObjectResponseFormat,
    /** The main loop's cache markers and its ear for the model's discovered limits. */
    layout?: {
      cacheBreakpoints?: number[]
      onModelCapabilities?: (capabilities: { maxInputTokens?: number; maxOutputTokens?: number }) => void
    },
  ): Promise<InferenceResult> => {
    signal?.throwIfAborted()
    const activeRoute = options.local || options.subscription ? null
      : buildDirectRoute(agentModel, runtimeModelConfig).stages[0]
    await assertOutcomeJobInferencePrice(deps.prisma, {
      outcomeJobId: context.run.outcomeJobId,
      organizationId: context.channel.organizationId,
      local: Boolean(options.local || options.subscription),
      provider: activeRoute?.provider ?? null, model: activeRoute?.model ?? null,
    })
    if (options.local) {
      let localTextReceived = false
      const streamRedactor = createStreamRedactor()
      const publishSafeLocalText = async (content: string): Promise<void> => {
        if (!streaming || runReplyIsRestricted(context)) return
        const safe = streamRedactor.push(content)
        if (!safe) return
        currentTurnStreamed = true
        await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.delta', {
          content: safe,
          runId: parseRunId(context.run.id),
        })
      }
      const result = await dispatchLocalInference({
        binding: options.local.binding, context, deps,
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
        // The host's thinking frames feed the same durable thought log as a
        // cloud provider's reasoning deltas; a silent utility call asks for
        // none, and so does an agent whose effort is `none`.
        onReasoningDelta: async (chunk) => {
          if (!streaming) return
          await options.thinkingRecorder.appendReasoning(chunk)
        },
        onTextDelta: async (content) => {
          localTextReceived = true
          await publishSafeLocalText(content)
        },
        // A local host's request carries no images (`LocalInferenceMessageSchema`),
        // so its model is one that cannot see them.
        providerInput: finalizeProvenancedProviderInput(
          prepareMessages ? await prepareMessages(messages, { supportsVision: false }) : messages,
        ),
        runFence: options.local.runFence, signal,
        thinking: streaming && reasoningEffort !== 'none',
        tools: tools.length > 0 ? tools : EMPTY_TOOL_CATALOG_SNAPSHOT.descriptors,
      })
      if (!allowEmptySuccess && !result.outputText && result.toolCalls.length === 0) {
        throw new Error('Inference execution produced no final answer')
      }
      if (!localTextReceived && result.outputText) await publishSafeLocalText(result.outputText)
      const tail = streamRedactor.flush()
      if (tail && streaming && !runReplyIsRestricted(context)) {
        currentTurnStreamed = true
        await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.delta', {
          content: tail,
          runId: parseRunId(context.run.id),
        })
      }
      return result
    }
    const documentStream = streaming ? deps.documentStream : undefined
    const controller = documentStream || !streaming || signal ? new AbortController() : null
    const cancelPoll = controller
      ? startCancellationPoll({
        documentStream,
        always: !streaming,
        onCancelled: () => controller.abort(),
        prisma: deps.prisma,
        runId: context.run.id,
      })
      : null

    const streamRedactor = createStreamRedactor()

    try {
      const mpr = await runInferenceGraph(deps.prisma, {
        actorContext: payload.actorContext,
        ...(allowEmptySuccess ? { allowEmptySuccess: true } : {}),
        agent: {
          id: context.agent.id,
          model: agentModel.model,
          provider: agentModel.provider,
          routingProfileId: null,
        },
        baseMessages: messages,
        ...(layout?.cacheBreakpoints ? { cacheBreakpoints: layout.cacheBreakpoints } : {}),
        ...(layout?.onModelCapabilities ? { onModelCapabilities: layout.onModelCapabilities } : {}),
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokensOverride: maxOutputTokens }),
        modelConfig: runtimeModelConfig,
        subscription: options.subscription
          ? {
            ownerUserId: options.subscription.ownerUserId,
            secretStore: deps.subscriptionSecrets ?? null,
            subscriptionId: options.subscription.subscriptionId,
          }
          : null,
        onInferenceAttempt: ({ invocationId }) => {
          documentStream?.beginInvocation(invocationId)
        },
        onToolCallDelta: (event) => {
          documentStream?.handleToolCallDelta(event)
        },
        onVisibleReasoningDelta: async (chunk) => {
          if (!streaming) return
          await options.thinkingRecorder.appendReasoning(chunk)
        },
        onVisibleTextDelta: async (chunk) => {
          if (!streaming) return
          currentTurnStreamed = true
          // The SSE stream is one broadcast to everyone watching the thread, so
          // it cannot be filtered per viewer the way the finished message is.
          // Once this run has consumed a source the room does not already imply,
          // its remaining text is withheld from the live lane entirely and read
          // back through the disclosure predicate instead.
          if (runReplyIsRestricted(context)) return
          // Emission trails the stream so a credential split across chunks is
          // never broadcast before the scanner has seen all of it.
          const safe = streamRedactor.push(chunk)
          if (!safe) return
          await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.delta', {
            content: safe,
            runId: parseRunId(context.run.id),
          })
        },
        organizationId: context.channel.organizationId,
        ...(prepareMessages ? { prepareMessages } : {}),
        reasoningEffort,
        stream: streaming,
        responseFormat,
        requestHeadersForProvider,
        signal: signal && controller ? AbortSignal.any([signal, controller.signal]) : controller?.signal ?? signal,
        // Note/compaction calls carry no tools at all; providers reject an empty
        // tool array, so the whole tool block is omitted instead.
        ...(tools.length > 0 ? { toolChoice: 'auto' as const, tools } : {}),
      })
      // The stream trails by a held-back tail; release it now the provider is
      // done, or the live lane ends short of the message it was previewing.
      const tail = streamRedactor.flush()
      if (tail && streaming && !runReplyIsRestricted(context)) {
        await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.delta', {
          content: tail,
          runId: parseRunId(context.run.id),
        })
      }
      if (mpr.status !== 'completed') {
        throw new Error(mpr.failure?.message ?? 'Inference execution produced no final answer')
      }
      return {
        correlationId: mpr.correlationId,
        finishReason: mpr.invocations[0]?.finishReason,
        invocations: mpr.invocations as unknown as InvocationRecord[],
        model: mpr.invocations[0]?.model ?? '',
        outputText: mpr.finalAnswer ?? '',
        provider: (mpr.invocations[0]?.provider ?? 'openai') as InferenceResult['provider'],
        ...(mpr.finalReasoning ? { reasoningText: mpr.finalReasoning } : {}),
        requestId: mpr.requestId,
        toolCalls: mpr.toolCalls,
      }
    } finally {
      cancelPoll?.stop()
    }
  }

  const call = (
    utilityOptions: RunUtilityOptions | undefined,
    ...args: Parameters<typeof unmeteredCall>
  ): Promise<InferenceResult> =>
    meterDelegationInference(deps.prisma, payload.actorContext, {
      agentId: context.agent.id, runId: context.run.id,
    }, async () => {
      const result = await unmeteredCall(...args)
      if (!utilityOptions?.utilityPurpose && !utilityOptions?.invocationMetadata) return result
      const metadata = {
        ...utilityOptions.invocationMetadata?.(result.outputText),
        ...(utilityOptions.utilityPurpose ? { utilityPurpose: utilityOptions.utilityPurpose } : {}),
      }
      // The ledger is idempotent: labels added after this write cannot replace
      // the first row when the run later persists its invocation sink.
      return { ...result, invocations: result.invocations.map((invocation) => ({
        ...invocation, metadata: { ...invocation.metadata, ...metadata },
      })) }
    })

  return {
    jevLane: decisionClient ? { client: decisionClient, usage: attribution } : null,
    consumeStreamedFlag: () => {
      const streamed = currentTurnStreamed
      currentTurnStreamed = false
      return streamed
    },
    runMain: (messages, tools, callOptions) => {
      currentTurnStreamed = false
      return call(
        undefined,
        messages, tools, runModel, true, callOptions?.stream !== false,
        callOptions?.maxOutputTokens, callOptions?.signal, callOptions?.prepareMessages,
        undefined,
        {
          ...(callOptions?.cacheBreakpoints ? { cacheBreakpoints: callOptions.cacheBreakpoints } : {}),
          ...(callOptions?.onModelCapabilities ? { onModelCapabilities: callOptions.onModelCapabilities } : {}),
        },
      )
    },
    runUtility: (messages, tools, utilityOptions) =>
      call(
        utilityOptions,
        // Utility calls assemble model-generated prompts outside the main
        // transcript adapters. Mark them at their one construction boundary;
        // the dispatcher still rejects any component an adapter forgot.
        options.local ? coverGeneratedUtilityInput(messages) : messages,
        tools.length > 0 ? tools : EMPTY_TOOL_CATALOG_SNAPSHOT.descriptors,
        options.utilityModel
          ? { model: options.utilityModel.model, provider: options.utilityModel.provider }
          : runModel,
        false,
        false,
        undefined, utilityOptions?.signal, undefined, utilityOptions?.responseFormat,
      ),
  }
}
