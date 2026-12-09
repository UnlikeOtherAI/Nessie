import { hasInvestigation, revalidateInvestigation } from './investigation-receipts.js'
import type { RunInference, RunUtilityOptions } from './run-inference-contract.js'
export { hasDocumentComposeTool, type RunInference, type RunUtilityOptions } from './run-inference-contract.js'
import { startHumanAuthorityMonitor } from '../human-authority-monitor.js'
import { loadConfig } from '@nessie/config'
import { resolveRunOutputCapacity, resolveStageOutputTokens, type InferenceOutputCapacity } from '../inference-output-capacity.js'
import { runRootBudgetedInference } from './root-inference-admission.js'
import { runInterruptionOf } from './run-control.js'
import { createAdmittedRunDecision } from './run-decision-admission.js'
import { admitRunModelSnapshot } from './run-model-snapshot.js'
import {
  attributionFromActorContext,
  EMPTY_TOOL_CATALOG_SNAPSHOT,
  type InferenceResult,
  type JsonObjectResponseFormat,
  type InvocationRecord,
  type ProviderMessage,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'
import {
  parseRunId,
  reasoningEffortForAgentEffort,
  type AgentEffort,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import { resolveWorkIdleLimitMs } from '@nessie/runtime'
import {
  buildDirectRoute, persistInvocationLedgerEvents, runInferenceGraph, type PrepareProviderMessages,
} from '../inference.js'
import { InferenceAbortedError } from '../inference-abort.js'
import { noteWorkActivity, startIdleWatchdog, WorkIdleError } from '../work-idle.js'
import { createProviderRequestHeadersResolver } from '../inference-identity.js'
import type { ThinkingRecorder } from './thinking-recorder.js'
import type { UtilityModel } from './utility-model.js'
import { meterDelegationInference } from '../delegation/inference.js'
import type { ExecutionDependencies, RunContext } from './types.js'
import type { RunSubscriptionBinding } from './subscription-binding.js'
import { runReplyIsRestricted } from './agent-message.js'
import { createStreamRedactor } from './stream-redaction.js'
import { NOTIFICATION_SUMMARY_INSTRUCTION, readNotificationSummary } from './notification-summary.js'
import { dispatchLocalInference } from './local-inference-dispatch.js'
import { estimatePromptTokensByAdapter } from './run-timing-stages.js'
import { memorySectionBudgetTokens } from './memory-budget.js'
import { contextWindowForModel } from '../context-window.js'
import { redactInferenceFailure } from './inference-failure-redaction.js'
import type { RunLocalInferenceBinding } from './local-inference-binding.js'
import {
  coverGeneratedUtilityInput,
  coverProviderInputComponent,
  finalizeProvenancedProviderInput,
} from './provenanced-provider-input.js'

const runtimeModelConfig = loadConfig().model

/** One call's route and the reasoning effort it asks for: the run's own, or the helper's. */
type RunModelRoute = { effort: AgentEffort; model: string | null; provider: string | null }

export const createRunInference = (
  deps: ExecutionDependencies,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>,
  context: RunContext,
  options: {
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
     * Ledger route. Every call this factory makes â€” main turn, delegates,
     * compaction, checkpoint notes â€” carries the same binding, so a run never
     * mixes a person's plan with the organization's credits.
     */
    subscription: RunSubscriptionBinding | null
    local?: { binding: RunLocalInferenceBinding; runFence: string } | null
    thinkingRecorder: ThinkingRecorder
    /** The organisation's Low tier for helper calls; null keeps them on the run's own model. */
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

  // The run's admitted model and effort: on the organisation's models, what
  // its tier resolved to at funding admission (`organisation-model.ts`).
  const runModel: RunModelRoute = {
    effort: context.agent.effort, model: context.agent.model, provider: context.agent.provider,
  }
  const workerModelSnapshot = admitRunModelSnapshot(context, {
    cloudRoute: !options.local && !options.subscription
      ? buildDirectRoute(runModel, runtimeModelConfig).stages[0]! : null,
    local: options.local ?? null, subscription: options.subscription,
    temperature: runtimeModelConfig.temperature ?? null,
  })

  const subscription = options.subscription ? {
    epoch: options.subscription.epoch, ownerUserId: options.subscription.ownerUserId,
    funding: { pin: options.subscription.fundingPin, ownerAuthority: options.subscription.ownerAuthority },
    secretStore: deps.subscriptionSecrets ?? null,
    subscriptionId: options.subscription.subscriptionId,
  } : null

  const performUnmeteredCall = async (
    messages: ProviderMessage[],
    tools: ToolSchemaDescriptor[],
    agentModel: RunModelRoute,
    allowEmptySuccess: boolean,
    streaming: boolean,
    maxOutputTokens?: number,
    signal?: AbortSignal,
    prepareMessages?: PrepareProviderMessages,
    responseFormat?: JsonObjectResponseFormat,
    admittedOutputCapacity?: InferenceOutputCapacity,
    /** A utility call: no thought log shows it, so a local host is not asked to think. */
    silent?: true,
    notificationSummary?: boolean,
  ): Promise<InferenceResult> => {
    signal?.throwIfAborted()
    await context.assertHumanAuthority?.()
    // Keep the provider's streaming transport and idle clock. Only the final, rechecked
    // reply may expose selected evidence; intermediate text and tool bytes stay private.
    const publishFrames = streaming && !hasInvestigation(context) && !context.liveFramesWithheld
    const streamRedactor = createStreamRedactor(notificationSummary)
    if (hasInvestigation(context)) await revalidateInvestigation(deps, payload, context)
    if (options.local) {
      let localTextReceived = false
      const publishSafeLocalText = async (content: string): Promise<void> => {
        await context.assertHumanAuthority?.()
        if (!publishFrames || runReplyIsRestricted(context)) return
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
          await context.assertHumanAuthority?.()
          if (!publishFrames) return
          await options.thinkingRecorder.appendReasoning(chunk)
        },
        onTextDelta: async (content) => {
          localTextReceived = true
          await publishSafeLocalText(content)
        },
        // Image preparation follows the exact model capability saved at selection.
        providerInput: finalizeProvenancedProviderInput(
          prepareMessages ? await prepareMessages(messages,
            { supportsVision: options.local.binding.supportsVision === true }) : messages,
        ),
        runFence: options.local.runFence, signal,
        thinking: !silent && reasoningEffort !== 'none',
        // The agent's effort rides along for a thinking turn, so an
        // owner-configured endpoint can keep a low-effort agent's thinking brief.
        // A local server takes `low | medium | high` (the sealed attempt
        // refuses more), so the two levels above `high` are sent as `high`.
        ...(personalInference ? { reasoningEffort: workerModelSnapshot.effort }
          : reasoningEffort === 'none' ? {}
            : { reasoningEffort: reasoningEffort === 'xhigh' || reasoningEffort === 'max' ? 'high' : reasoningEffort }),
        // A model without tool calling still answers; it is simply offered no tools.
        tools: options.local.binding.supportsTools === false ? []
          : tools.length > 0 ? tools : EMPTY_TOOL_CATALOG_SNAPSHOT.descriptors,
      })
      if (!allowEmptySuccess && !result.outputText && result.toolCalls.length === 0) {
        throw new Error('Inference execution produced no final answer')
      }
      if (!localTextReceived && result.outputText) await publishSafeLocalText(result.outputText)
      await context.assertHumanAuthority?.()
      const tail = streamRedactor.flush()
      if (tail && publishFrames && !runReplyIsRestricted(context)) {
        currentTurnStreamed = true
        await deps.realtimeTransport.publishSse(context.run.threadId, 'stream.delta', {
          content: tail,
          runId: parseRunId(context.run.id),
        })
      }
      return result
    }
    const documentStream = publishFrames ? deps.documentStream : undefined
    // A streamed call lives while it streams: every delta â€” text, reasoning,
    // a tool call's arguments â€” restarts the idle limit, and only a call silent
    // for all of it is cut off. The run's Stop and Pause arrive in `signal`.
    const idle = streaming ? new AbortController() : null
    const subject = agentModel.model ?? agentModel.provider ?? 'The model'
    const watchdog = idle
      ? startIdleWatchdog(idleLimitMs, () => idle.abort(new WorkIdleError(subject, idleLimitMs)))
      : null
    const alive = (): void => watchdog?.touch()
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
        onInferenceAttempt: async ({ invocationId }) => {
          await context.assertHumanAuthority?.()
          alive()
          if (publishFrames) await context.cardPreviews?.reset()
          documentStream?.beginInvocation(invocationId)
        },
        onToolCallDelta: async (event) => {
          await context.assertHumanAuthority?.()
          alive()
          if (publishFrames && event.toolName === 'card_post' && event.id) {
            await context.cardPreviews?.start(event.id)
          }
          documentStream?.handleToolCallDelta(event)
        },
        onVisibleReasoningDelta: async (chunk) => {
          await context.assertHumanAuthority?.()
          alive()
          if (!publishFrames) return
          await options.thinkingRecorder.appendReasoning(chunk)
        },
        onVisibleTextDelta: async (chunk) => {
          await context.assertHumanAuthority?.()
          alive()
          if (!publishFrames) return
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
        reasoningEffort: reasoningEffortForAgentEffort(agentModel.effort),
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
      await context.assertHumanAuthority?.()
      const tail = streamRedactor.flush()
      if (tail && publishFrames && !runReplyIsRestricted(context)) {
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
      if (publishFrames) await context.cardPreviews?.reset()
      if (idle?.signal.aborted && !signal?.aborted) throw idle.signal.reason
      throw error
    } finally {
      watchdog?.dispose()
    }
  }
  const unmeteredCall = async (...args: Parameters<typeof performUnmeteredCall>): Promise<InferenceResult> => {
    const monitor = context.assertHumanAuthority ? startHumanAuthorityMonitor(context.assertHumanAuthority) : null
    if (monitor) args[6] = args[6] ? AbortSignal.any([args[6], monitor.signal]) : monitor.signal
    try { return await performUnmeteredCall(...args) } catch (error) {
      if (monitor?.signal.aborted) throw monitor.signal.reason
      throw error
    } finally { monitor?.dispose() }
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
    await context.assertHumanAuthority?.()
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
    }
    try {
      const work = async (maxOutputTokens: number | undefined) => {
        args[5] = maxOutputTokens
        return meterDelegationInference(deps.prisma, payload.actorContext, {
          agentId: context.agent.id, runId: context.run.id,
        }, async () => {
          const result = await unmeteredCall(...args)
          if (!utilityOptions?.utilityPurpose && !utilityOptions?.invocationMetadata) return result
          const metadata = {
            ...utilityOptions.invocationMetadata?.(result.outputText),
            ...(utilityOptions.utilityPurpose ? { utilityPurpose: utilityOptions.utilityPurpose } : {}),
          }
          // Labels added after the idempotent ledger write cannot replace its first row.
          return { ...result, invocations: result.invocations.map(invocation => ({
            ...invocation, metadata: { ...invocation.metadata, ...metadata },
          })) }
        })
      }
      // Local calls bind accounting to their durable attempt before publication.
      // A disposable worker-promise reservation would duplicate that liability.
      if (options.local) return await work(args[5])
      return await runRootBudgetedInference(deps.prisma, { rootRunId, runId: context.run.id,
        inputTokens: admittedInputTokens, maxOutputTokens: args[5], signal: args[6], control,
        child: Boolean(utilityOptions?.child || context.run.delegationInvocationId),
      }, work)
    } catch (error) {
      if (error instanceof Error) {
        const invocation = redactInferenceFailure(error, utilityOptions?.utilityPurpose)
        if (invocation) {
          await persistInvocationLedgerEvents(deps.prisma, { actorContext: payload.actorContext,
            agentId: context.agent.id, runId: context.run.id, invocations: [invocation] })
        }
      }
      throw error
    }
  }
  return {
    utilityContextWindowTokens: options.utilityModel ? contextWindowForModel(options.utilityModel.model)
      : options.local?.binding.numCtx ?? context.run.modelContextWindowTokens ?? contextWindowForModel(runModel.model),
    lowCostHelper: {
      // A builtin tool's helper call: the organisation's Low tier, or the
      // run's own model on a person's own lane.
      configured: Boolean(options.utilityModel || options.local || options.subscription),
      run: async (work, messages, utilityOptions) => {
        const model = options.local || options.subscription ? runModel : options.utilityModel
        if (!model) throw new Error('No low-cost helper model is available in this team.')
        return call(
          { ...utilityOptions, utilityPurpose: 'utility', invocationMetadata: () => ({ work }) },
          options.local ? coverGeneratedUtilityInput(messages) : messages,
          EMPTY_TOOL_CATALOG_SNAPSHOT.descriptors,
          // The response format is a positional argument of the call, not an
          // option: left off, the provider was never asked for a JSON object
          // and a fenced answer failed the caller's parse.
          model, false, false, undefined, utilityOptions?.signal, undefined,
          utilityOptions?.responseFormat, undefined, true,
        )
      },
    },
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
    runMain: async (messages, tools, callOptions) => {
      currentTurnStreamed = false
      if (callOptions?.prepareMessages) mainPrepareMessages = callOptions.prepareMessages
      const summarize = callOptions?.notificationSummary
      if (summarize) messages = [...messages, coverProviderInputComponent({ role: 'system',
        content: NOTIFICATION_SUMMARY_INSTRUCTION }, 'prompt_system')]
      const result = await call(
        // Timing only: the prompt's size per source adapter, for run.stages.
        { invocationMetadata: () => ({
          memoryBudgetTokens: memorySectionBudgetTokens(context.run.modelContextWindowTokens),
          promptTokensByAdapter: estimatePromptTokensByAdapter(messages, tools, context.promptSections),
        }) },
        messages, tools, runModel, true, callOptions?.stream !== false && !context.mailAutomation,
        callOptions?.maxOutputTokens, callOptions?.signal, callOptions?.prepareMessages,
        undefined, undefined, undefined, summarize,
      )
      return summarize ? { ...result, ...readNotificationSummary(result.outputText) } : result
    },
    runUtility: (messages, tools, utilityOptions) =>
      call(
        { ...utilityOptions, utilityPurpose: utilityOptions?.utilityPurpose ?? 'utility' },
        // Utility calls assemble model-generated prompts outside the main
        // transcript adapters. Mark them at their one construction boundary;
        // the dispatcher still rejects any component an adapter forgot.
        options.local ? coverGeneratedUtilityInput(messages) : messages,
        tools.length > 0 ? tools : EMPTY_TOOL_CATALOG_SNAPSHOT.descriptors,
        options.utilityModel && !utilityOptions?.continuesMainCall ? options.utilityModel : runModel,
        utilityOptions?.allowEmptySuccess === true,
        false,
        // A personal subscription cannot set an output cap; it keeps its pinned natural capacity.
        personalInference ? undefined : utilityOptions?.maxOutputTokens, utilityOptions?.signal,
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
