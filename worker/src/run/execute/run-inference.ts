import { loadConfig } from '@nessie/config'
import { randomUUID } from 'node:crypto'
import { reserveRootInference, rootInferenceInvocationId, settleRootInference } from '@nessie/team-admin'
import { resolveRunOutputCapacity, resolveStageOutputTokens, type InferenceOutputCapacity } from '../inference-output-capacity.js'
import { reserveChildInferenceAfterSibling, rethrowRootBudgetAdmission } from './root-budget-retry.js'
import { createAdmittedRunDecision } from './run-decision-admission.js'
import { createInferenceDeadline } from './inference-deadline.js'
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
import { KB_DOCUMENT_COMPOSE_TOOL_ID } from '@nessie/runtime'
import type { DelegateToolResultCapture } from '../delegate.js'
import {
  buildDirectRoute, persistInvocationLedgerEvents, runInferenceGraph, type PrepareProviderMessages,
} from '../inference.js'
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
  const route = !options.local && !options.subscription
    ? buildDirectRoute(runModel, runtimeModelConfig).stages[0]! : null
  const workerModelSnapshot: WorkerModelSnapshot = {
    version: 1, effort: context.agent.effort,
    temperature: options.local ? null : runtimeModelConfig.temperature ?? null,
    provider: options.local ? 'local/ollama' : options.subscription?.fundingPin.provider ?? route!.provider,
    model: options.local?.binding.modelName ?? options.subscription?.fundingPin.model ?? route!.model,
    lane: options.local ? 'local' : options.subscription ? 'subscription' : 'cloud',
    contextStrategy: (context.run as { contextStrategy?: WorkerModelSnapshot['contextStrategy'] }).contextStrategy ?? 'standard',
    contextPolicyRevision: (context.run as { contextPolicyRevision?: string | null }).contextPolicyRevision ?? null,
    ...(options.subscription ? {
      subscriptionId: options.subscription.subscriptionId, subscriptionEpoch: options.subscription.epoch,
      fundingVersion: options.subscription.fundingPin.version,
    } : {}),
    ...(options.local ? {
      localBindingId: options.local.binding.bindingId, localBindingRevision: options.local.binding.revision,
      localHostEpoch: options.local.binding.hostEpoch, localManifestDigest: options.local.binding.manifestDigest,
      localHostId: options.local.binding.hostId, localContextWindowTokens: options.local.binding.numCtx,
    } : {}),
  }
  const inherited = (context as RunContext & {
    workerAssignment?: { model: WorkerModelSnapshot }
  }).workerAssignment?.model
  if (inherited) {
    workerModelSnapshot.temperature = inherited.temperature
    workerModelSnapshot.contextStrategy = inherited.contextStrategy
    workerModelSnapshot.contextPolicyRevision = inherited.contextPolicyRevision
    if (JSON.stringify(workerModelSnapshot) !== JSON.stringify(inherited)) {
      // Object order is not authority; compare all admitted settings explicitly.
      for (const key of Object.keys(inherited) as Array<keyof WorkerModelSnapshot>) {
        if (workerModelSnapshot[key] !== inherited[key]) throw new Error(`Worker model binding changed: ${key}. No alternate route is allowed.`)
      }
    }
  }
  if (!options.local && workerModelSnapshot.temperature === null) {
    throw new Error('The admitted non-local route has no resolved temperature; settings cannot be substituted.')
  }
  Object.assign(context, { workerModelSnapshot })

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
    deadlineAt?: Date,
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
        ...(deadlineAt ? { deadlineAt } : {}),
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
        thinking: reasoningEffort !== 'none',
        // The agent's effort rides along for a thinking turn, so an
        // owner-configured endpoint can keep a low-effort agent's thinking brief.
        ...(reasoningEffort === 'none' ? {} : { reasoningEffort }),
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
        baseMessages: messages, admittedOutputCapacity,
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokensOverride: maxOutputTokens }),
        modelConfig: { ...runtimeModelConfig,
          temperature: workerModelSnapshot.temperature! },
        subscription,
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
  const call = async (
    utilityOptions: RunUtilityOptions | undefined,
    ...args: Parameters<typeof unmeteredCall>
  ): Promise<InferenceResult> => {
    let disposeDeadline: (() => void) | undefined
    const protectedContext = context as RunContext & {
      admitProviderContext?: (messages: ProviderMessage[]) => Promise<ProviderMessage[]>
      assertContextSources?: () => Promise<void>
    }
    args[0] = await protectedContext.admitProviderContext?.(args[0]) ?? args[0]
    await protectedContext.assertContextSources?.()
    args[6]?.throwIfAborted()
    if (options.local) {
      args[5] = resolveStageOutputTokens({
        capabilityMaxOutputTokens: options.local.binding.maxOutputTokens,
        requiresProviderOutputLimit: true, requestedMaxOutputTokens: args[5],
      })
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
    if (rootRunId) {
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
      if (reservation.maxActiveMs !== undefined) {
        args[10] = new Date(Date.now() + reservation.maxActiveMs)
        const { signal, dispose } = createInferenceDeadline(reservation.maxActiveMs)
        disposeDeadline = dispose
        args[6] = args[6] ? AbortSignal.any([args[6], signal]) : signal
      }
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
      if (rootRunId && reserved) await settleRootInference(deps.prisma, {
        rootRunId, invocationId: reservationId, status: 'unknown',
      })
      if (error instanceof Error) {
        const invocation = redactInferenceFailure(error, utilityOptions?.utilityPurpose)
        if (rootRunId && reserved) Object.assign(error, { rootInferenceUsageUnknown: true })
        if (invocation) {
          await persistInvocationLedgerEvents(deps.prisma, { actorContext: payload.actorContext,
            agentId: context.agent.id, runId: context.run.id, invocations: [invocation] })
        }
      }
      throw error
    } finally { disposeDeadline?.() }
  }
  return {
    workerModelSnapshot,
    decide: decisionClient
      ? createAdmittedRunDecision(deps.prisma, context, decisionClient, attribution)
      : null,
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
        options.utilityModel
          ? { model: options.utilityModel.model, provider: options.utilityModel.provider }
          : runModel,
        false,
        false,
        undefined, utilityOptions?.signal, undefined, utilityOptions?.responseFormat,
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
