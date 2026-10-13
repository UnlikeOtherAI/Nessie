import { loadConfig } from '@nessie/config'
import { randomUUID } from 'node:crypto'
import { reserveRootInference, rootInferenceInvocationId, settleRootInference } from '@nessie/team-admin'
import {
  resolveRunOutputCapacity, resolveStageOutputTokens, type InferenceOutputCapacity,
} from '../inference-output-capacity.js'
import { reserveChildInferenceAfterSibling, rethrowRootBudgetAdmission } from './root-budget-retry.js'
import { createAdmittedRunDecision } from './run-decision-admission.js'
import { admitRunModelSnapshot } from './run-model-snapshot.js'
import {
  attributionFromActorContext,
  EMPTY_TOOL_CATALOG_SNAPSHOT,
  type InferenceResult,
  type JsonObjectResponseFormat,
  type RunDecisionEvaluator,
  type InvocationRecord,
  type ProviderMessage,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'
import {
  parseRunId,
  reasoningEffortForAgentEffort,
  type RunExecuteJobPayload,
  type WorkerModelSnapshot,
} from '@nessie/schemas'
import { KB_DOCUMENT_COMPOSE_TOOL_ID, resolveWorkIdleLimitMs } from '@nessie/runtime'
import type { DelegateToolResultCapture } from '../delegate.js'
import {
  buildDirectRoute, persistInvocationLedgerEvents, runInferenceGraph, type PrepareProviderMessages,
} from '../inference.js'
import { runInterruptionOf } from './run-control.js'
import { InferenceAbortedError } from '../inference-abort.js'
import { noteWorkActivity, startIdleWatchdog, WorkIdleError } from '../work-idle.js'
import { createProviderRequestHeadersResolver } from '../inference-identity.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import type { UtilityModel } from './utility-model.js'
import { meterDelegationInference } from '../delegation/inference.js'
import type { BudgetModelOverride, ExecutionDependencies, RunContext } from './types.js'
import type { RunSubscriptionBinding } from './subscription-binding.js'
import { runReplyIsRestricted } from './agent-message.js'
import { createStreamRedactor } from './stream-redaction.js'
import { dispatchLocalInference } from './local-inference-dispatch.js'
import { estimatePromptTokensByAdapter } from './run-timing-stages.js'
import { redactInferenceFailure } from './inference-failure-redaction.js'
import type { RunLocalInferenceBinding } from './local-inference-binding.js'
import {
  coverGeneratedUtilityInput,
  finalizeProvenancedProviderInput,
} from './provenanced-provider-input.js'

const runtimeModelConfig = loadConfig().model

export type RunUtilityOptions = {
  /** Structural child attribution for root reservations, never model-supplied authority. */
  child?: true
  /**
   * The messages extend the latest main turn's: send them on the run's own
   * model through that turn's image step, so the shared prefix reaches the
   * provider exactly as the main turn sent it.
   */
  continuesMainCall?: true
  responseFormat?: JsonObjectResponseFormat
  toolResults?: DelegateToolResultCapture[]
  signal?: AbortSignal
  utilityPurpose?: 'utility' | 'follow_up_review' | 'reviewer'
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
  /** The lane every call of this run takes; the completion review's form follows it. */
  lane: WorkerModelSnapshot['lane']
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

export const createRunInference = (
  deps: ExecutionDependencies,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>,
  context: RunContext,
  options: {
    budgetModelOverride: BudgetModelOverride | null
    /**
     * The run-scoped Stop/Pause signal while the loop executes
     * (`run-control.ts`), undefined after it: every call this factory makes
     * listens to it, so a person's Stop or Pause ends the call in flight.
     */
    controlSignal?: () => AbortSignal | undefined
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
  // The image step the main turn hands `runMain`. A call continuing that turn
  // renders the shared prefix through it again, or the prefix would differ.
  let mainPrepareMessages: PrepareProviderMessages | undefined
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
  const personalInference = options.local?.binding.personalInference
  const decisionClient = options.subscription || options.local ? undefined : deps.decisionClient
  const idleLimitMs = resolveWorkIdleLimitMs()

  const runModel = {
    model: options.budgetModelOverride?.model ?? context.agent.model,
    provider: options.budgetModelOverride?.provider ?? context.agent.provider,
  }
  const workerModelSnapshot = admitRunModelSnapshot(context, {
    cloudRoute: !options.local && !options.subscription
      ? buildDirectRoute(runModel, runtimeModelConfig).stages[0]! : null,
    local: options.local ?? null, subscription: options.subscription,
    temperature: runtimeModelConfig.temperature ?? null,
  })

  const subscription = options.subscription ? {
    epoch: options.subscription.epoch, ownerUserId: options.subscription.ownerUserId,
    fundingPin: options.subscription.fundingPin, secretStore: deps.subscriptionSecrets ?? null,
    subscriptionId: options.subscription.subscriptionId,
  } : null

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
    admittedOutputCapacity?: InferenceOutputCapacity,
    /** A utility call: no thought log shows it, so a local host is not asked to think. */
    silent?: true,
  ): Promise<InferenceResult> => {
    signal?.throwIfAborted()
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
        binding: options.local.binding, context, deps, idleLimitMs,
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
        thinking: !silent && reasoningEffort !== 'none',
        // The agent's effort rides along for a thinking turn, so an
        // owner-configured endpoint can keep a low-effort agent's thinking brief.
        ...(reasoningEffort === 'none' ? {} : { reasoningEffort: personalInference
          ? workerModelSnapshot.effort === 'none' ? undefined : workerModelSnapshot.effort : reasoningEffort }),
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
    // A streamed call lives while it streams: every delta — text, reasoning,
    // a tool call's arguments — restarts the idle limit, and only a call silent
    // for all of it is cut off. The run's Stop and Pause arrive in `signal`.
    const idle = streaming ? new AbortController() : null
    const subject = agentModel.model ?? agentModel.provider ?? 'The model'
    const watchdog = idle
      ? startIdleWatchdog(idleLimitMs, () => idle.abort(new WorkIdleError(subject, idleLimitMs)))
      : null
    const alive = (): void => watchdog?.touch()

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
        baseMessages: messages, admittedOutputCapacity,
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokensOverride: maxOutputTokens }),
        modelConfig: { ...runtimeModelConfig,
          temperature: workerModelSnapshot.temperature! },
        subscription,
        onInferenceAttempt: ({ invocationId }) => {
          alive()
          documentStream?.beginInvocation(invocationId)
        },
        onToolCallDelta: (event) => {
          alive()
          documentStream?.handleToolCallDelta(event)
        },
        onVisibleReasoningDelta: async (chunk) => {
          alive()
          if (!streaming) return
          await options.thinkingRecorder.appendReasoning(chunk)
        },
        onVisibleTextDelta: async (chunk) => {
          alive()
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
        signal: signal && idle ? AbortSignal.any([signal, idle.signal]) : idle?.signal ?? signal,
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
    } catch (error) {
      if (idle?.signal.aborted && !signal?.aborted) throw idle.signal.reason
      throw error
    } finally {
      watchdog?.dispose()
    }
  }
  const call = async (
    utilityOptions: RunUtilityOptions | undefined,
    ...args: Parameters<typeof unmeteredCall>
  ): Promise<InferenceResult> => {
    // The run's Stop and Pause reach every call, beside whatever signal its
    // caller passed (a sub-agent's own, a review's).
    const control = options.controlSignal?.()
    if (control) args[6] = args[6] ? AbortSignal.any([args[6], control]) : control
    try {
      const result = await admittedCall(utilityOptions, args, control)
      // A finished call is a sign of life of the tool call it runs inside (a sub-agent's).
      noteWorkActivity()
      return result
    } catch (error) {
      // Interrupted is stopped, whatever the call threw on its way out: never
      // retried, never read as a provider failure (`callInferenceWithRetry`).
      if (runInterruptionOf(control) && !(error instanceof InferenceAbortedError)) {
        throw new InferenceAbortedError(error)
      }
      throw error
    }
  }
  const admittedCall = async (
    utilityOptions: RunUtilityOptions | undefined,
    args: Parameters<typeof unmeteredCall>,
    control: AbortSignal | undefined,
  ): Promise<InferenceResult> => {
    const protectedContext = context as RunContext & {
      admitProviderContext?: (messages: ProviderMessage[]) => Promise<ProviderMessage[]>
      assertContextSources?: () => Promise<void>
    }
    args[0] = await protectedContext.admitProviderContext?.(args[0]) ?? args[0]
    await protectedContext.assertContextSources?.()
    args[6]?.throwIfAborted()
    if (options.local && !personalInference) {
      args[5] = resolveStageOutputTokens({
        capabilityMaxOutputTokens: options.local.binding.maxOutputTokens,
        requiresProviderOutputLimit: true, requestedMaxOutputTokens: args[5],
      })
    }
    if (personalInference) {
      if (args[5] !== undefined && args[5] < personalInference.naturalMaxOutputTokens) {
        throw new Error('ChatGPT cannot enforce this smaller output cap. Remove it or choose a supported model.')
      }
      args[5] = undefined // SIWC does not support max_output_tokens; natural capacity remains pinned.
    }
    if (!options.local) {
      const selected = buildDirectRoute(args[2], runtimeModelConfig).stages[0]!
      args[9] = await resolveRunOutputCapacity(deps.prisma, { modelConfig: runtimeModelConfig,
        organizationId: context.channel.organizationId, providerKey: selected.provider,
        requestedModel: selected.model, requestHeadersForProvider, subscription })
      args[5] = resolveStageOutputTokens({ capabilityMaxOutputTokens: args[9].maxOutputTokens,
        requiresProviderOutputLimit: true, requestedMaxOutputTokens: args[5] })
      args[6]?.throwIfAborted()
    }
    const rootRunId = context.run.goalBudgetRootRunId ?? context.run.delegationRootRunId ?? context.run.id
    const reservationId = rootInferenceInvocationId(context.run.id, randomUUID())
    let reserved = false
    let admittedInputTokens = 0
    if (rootRunId && !personalInference) {
      const hasImages = args[0].some((message) => message.role === 'user' && Boolean(message.images?.length))
      const inputCapacity = options.local?.binding.numCtx ?? context.run.modelContextWindowTokens
      if (hasImages && (!inputCapacity || !Number.isSafeInteger(inputCapacity) || inputCapacity <= 0
        || (!options.local && args[2].model !== workerModelSnapshot.model))) {
        throw new Error('This multimodal call has no verified input capacity for its exact model.')
      }
      // Image encoding/URL length cannot bound visual tokens. Admit the entire
      // verified window as input liability; text uses conservative UTF-8 bytes.
      const inputTokens = hasImages ? inputCapacity! :
        new TextEncoder().encode(JSON.stringify({ messages: args[0], tools: args[1] })).length + 4096
      admittedInputTokens = inputTokens
      const child = utilityOptions?.child || Boolean(context.run.delegationInvocationId)
      const admission = {
        rootRunId, invocationId: reservationId, inputTokens,
        maxOutputTokens: args[5],
        child,
      }
      const reservation = child
        ? await reserveChildInferenceAfterSibling(deps.prisma, admission, args[6])
        : await reserveRootInference(deps.prisma, admission).catch(rethrowRootBudgetAdmission)
      reserved = true
      args[5] = reservation.maxOutputTokens
    }
    const startedAt = Date.now()
    try {
      const result = await meterDelegationInference(deps.prisma, payload.actorContext, {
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
      if (rootRunId && reserved) {
        const usage = result.invocations.map((invocation) => invocation.usage)
        const complete = usage.length > 0 && usage.every((entry) =>
          typeof entry.inputTokens === 'number' && typeof entry.outputTokens === 'number')
        await settleRootInference(deps.prisma, { rootRunId, invocationId: reservationId,
          status: complete ? 'confirmed' : 'unknown',
          ...(complete ? {
            inputTokens: usage.reduce((sum, entry) => sum + (entry.inputTokens ?? 0)
              + (entry.cacheReadTokens ?? 0) + (entry.cacheWriteTokens ?? 0), 0),
            outputTokens: usage.reduce((sum, entry) => sum + (entry.outputTokens ?? 0), 0),
            activeMs: Date.now() - startedAt,
          } : {}),
        })
      }
      return result
    } catch (error) {
      // A person's Stop or Pause ends the call on purpose. Its liability closes
      // at exactly what was admitted for it — what an unknown outcome would
      // hold — without the unknown state that refuses all later spending, so
      // the Continue after a Pause can still run on the same root.
      const interrupted = runInterruptionOf(control) !== null
      if (rootRunId && reserved) await settleRootInference(deps.prisma, interrupted
        ? { rootRunId, invocationId: reservationId, status: 'confirmed', inputTokens: admittedInputTokens,
          outputTokens: args[5] ?? 0, activeMs: Date.now() - startedAt }
        : { rootRunId, invocationId: reservationId, status: 'unknown' })
      if (error instanceof Error) {
        const invocation = redactInferenceFailure(error, utilityOptions?.utilityPurpose)
        if (rootRunId && reserved && !interrupted) Object.assign(error, { rootInferenceUsageUnknown: true })
        if (invocation) {
          await persistInvocationLedgerEvents(deps.prisma, { actorContext: payload.actorContext,
            agentId: context.agent.id, runId: context.run.id, invocations: [invocation] })
        }
      }
      throw error
    }
  }
  return {
    lane: workerModelSnapshot.lane,
    workerModelSnapshot,
    decide: decisionClient
      ? createAdmittedRunDecision(deps.prisma, context, decisionClient, attribution, options.controlSignal)
      : null,
    consumeStreamedFlag: () => {
      const streamed = currentTurnStreamed
      currentTurnStreamed = false
      return streamed
    },
    runMain: (messages, tools, callOptions) => {
      currentTurnStreamed = false
      if (callOptions?.prepareMessages) mainPrepareMessages = callOptions.prepareMessages
      return call(
        // Timing only: the prompt's size per source adapter, for run.stages.
        { invocationMetadata: () => ({ promptTokensByAdapter: estimatePromptTokensByAdapter(messages, tools) }) },
        messages, tools, runModel, true, callOptions?.stream !== false && !context.mailAutomation,
        callOptions?.maxOutputTokens, callOptions?.signal, callOptions?.prepareMessages,
      )
    },
    runUtility: (messages, tools, utilityOptions) =>
      call(
        { ...utilityOptions, utilityPurpose: utilityOptions?.utilityPurpose ?? 'utility' },
        // Utility calls assemble model-generated prompts outside the main
        // transcript adapters. Mark them at their one construction boundary;
        // the dispatcher still rejects any component an adapter forgot.
        options.local ? coverGeneratedUtilityInput(messages) : messages,
        tools.length > 0 ? tools : EMPTY_TOOL_CATALOG_SNAPSHOT.descriptors,
        options.utilityModel && !utilityOptions?.continuesMainCall
          ? { model: options.utilityModel.model, provider: options.utilityModel.provider }
          : runModel,
        false,
        false,
        undefined, utilityOptions?.signal,
        utilityOptions?.continuesMainCall ? mainPrepareMessages : undefined,
        utilityOptions?.responseFormat, undefined, true,
      ),
    runWorker: (messages, tools, workerOptions) => call(
      { ...workerOptions, child: true, invocationMetadata: (output) => ({
        ...workerOptions?.invocationMetadata?.(output), taskWorker: true,
      }) },
      options.local ? coverGeneratedUtilityInput(messages) : messages,
      tools, runModel, true, false, undefined, workerOptions?.signal, undefined, workerOptions?.responseFormat,
    ),
  }
}
