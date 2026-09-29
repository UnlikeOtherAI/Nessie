import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { cacheMarkerPlan, promptCacheKey, type RequestShape } from '@deep/agent'
import {
  buildPromptCacheKey,
  isLedgerEndpoint,
  createInferenceService,
  isRequesterIdentityRefusal,
  providerFailureDetails,
  type ModelProviderConfig,
  type JsonObjectResponseFormat,
  type ProviderMessage,
  type ProviderToolCall,
  type ToolSchemaDescriptor,
} from '@nessie/runtime'
import {
  redactDetectedSecrets,
  type AuthorizedActionContext,
  type CandidateOutput,
  type InvocationRecord,
  type OperationType,
  type ProviderReasoningEffort,
  type RouteStage,
  type RoutingMode,
  type StepMetadataStep,
} from '@nessie/schemas'
import { findLedgerModelOutputTokenCap } from '@nessie/team-admin'
import {
  resolveRuntimeProvider,
  resolveStageProviderConfig,
  type ResolvedProviderConfig,
  type RunnableProvider,
  type StageSubscriptionBinding,
} from './inference-provider.js'
import type { ProviderRequestHeadersResolver } from './inference-identity.js'
import { InferenceAbortedError } from './inference-abort.js'

// The cache-key derivation lives in @nessie/runtime beside the connectors
// that consume it, shared with the model client's utility calls. The anchor it
// hashes (`baseMessages[0]`) must stay the byte-stable system block
// `buildModelPrompt` puts first — never a message carrying per-run content.
export { buildPromptCacheKey }

/**
 * The industry request shape a lane speaks, for deep.agent's marker plan:
 * block breakpoints on the Messages lanes, a key on the OpenAI-shaped ones.
 */
const requestShapeOf = (runtimeProvider: RunnableProvider): RequestShape => {
  switch (runtimeProvider) {
    case 'kimi':
    case 'anthropic-messages':
      return 'anthropic-messages'
    case 'codex-subscription':
      return 'openai-responses'
    default:
      return 'openai-chat'
  }
}

/**
 * The conversation's last step before this call's provider sees it, once the
 * call's own connector has said whether its model can see images. The main
 * loop reads its tool images in here (`message-attachments.ts` →
 * `renderPromptImages`); it must not throw.
 */
export type PrepareProviderMessages = (
  messages: ProviderMessage[],
  model: { supportsVision: boolean },
) => Promise<ProviderMessage[]>

export type StageExecutionSuccess = {
  candidate: CandidateOutput
  invocation: InvocationRecord
  /** The turn's visible reasoning, replayed by the loop where the provider needs it. */
  reasoningText: string
  toolCalls: ProviderToolCall[]
}

/**
 * Capability limits are hard admission ceilings. An explicit caller allowance
 * is already bounded by its run; the provider snapshot may only narrow it.
 */
export const resolveStageOutputTokens = (input: {
  capabilityMaxOutputTokens?: number
  requiresProviderOutputLimit?: boolean
  requestedMaxOutputTokens?: number
}): number | undefined => input.requestedMaxOutputTokens === undefined
  ? input.requiresProviderOutputLimit ? input.capabilityMaxOutputTokens : undefined
  : Math.min(
  input.requestedMaxOutputTokens,
  input.capabilityMaxOutputTokens ?? Number.POSITIVE_INFINITY,
)

type StageExecutionFailure = Error & {
  creditRefusal?: 'ledger'
  invocation?: InvocationRecord
  providerCode?: string
  /** The requester could not be signed as (`isRequesterIdentityRefusal`). */
  requesterIdentityRefused?: true
  stageId?: string
  statusCode?: number
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const toErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Inference execution failed unexpectedly'

const createStageFailure = (
  message: string,
  input?: {
    invocation?: InvocationRecord
    providerFailure?: {
      creditRefusal?: 'ledger'
      providerCode?: string
      statusCode?: number
    }
    requesterIdentityRefused?: boolean
    stageId?: string
  },
): StageExecutionFailure => {
  const error = new Error(message) as StageExecutionFailure
  error.creditRefusal = input?.providerFailure?.creditRefusal
  error.invocation = input?.invocation
  error.providerCode = input?.providerFailure?.providerCode
  if (input?.requesterIdentityRefused) error.requesterIdentityRefused = true
  error.stageId = input?.stageId
  error.statusCode = input?.providerFailure?.statusCode
  return error
}

const buildVisibleStageMessages = (
  baseMessages: ProviderMessage[],
  upstream: CandidateOutput[],
): ProviderMessage[] => {
  const redactMessages = (messages: ProviderMessage[]): ProviderMessage[] =>
    messages.map((message) => {
      if (typeof message.content !== 'string') return message
      return { ...message, content: redactDetectedSecrets(message.content) } as ProviderMessage
    })

  if (upstream.length === 0) return redactMessages(baseMessages)

  const upstreamContext = upstream
    .map((candidate) => {
      const lines = [
        `Stage: ${candidate.stageId}`,
        `Role: ${candidate.stageRole}`,
      ]

      if (candidate.outputText.trim()) {
        lines.push('Output:')
        lines.push(candidate.outputText.trim())
      }

      return lines.join('\n')
    })
    .join('\n\n')

  return redactMessages([
    ...baseMessages,
    {
      content: [
        'Upstream stage outputs are available for this step.',
        'Use them as intermediate context when producing the final answer.',
        upstreamContext,
      ].join('\n\n'),
      role: 'system' as const,
    },
  ])
}

const resolveStepMetadata = (
  mode: RoutingMode,
  stage: RouteStage,
  stageIndex: number,
): StepMetadataStep => {
  if (stage.role === 'advisor') {
    return 'advisor'
  }
  if (stage.role === 'synthesizer') {
    return 'synthesizer'
  }
  if (stage.role === 'judge') {
    return 'judge'
  }
  if (stage.role === 'shadow') {
    return 'shadow'
  }
  if (mode === 'fallback' && stageIndex > 0) {
    return 'fallback'
  }
  return 'primary'
}

const resolveOperationType = (stage: RouteStage): OperationType =>
  stage.role === 'judge' ? 'reasoning' : 'chat'

export const executeStage = async (
  prisma: PrismaClient,
  input: {
    actorContext: AuthorizedActionContext
    /** The main agent loop owns the bounded recovery for a true empty success. */
    allowEmptySuccess?: boolean
    baseMessages: ProviderMessage[]
    /**
     * The prompt layout's breakpoints, as indexes into `baseMessages`. Rendered
     * per request shape by deep.agent's `cacheMarkerPlan`: the Messages lanes
     * carry them on the request, the OpenAI-shaped lanes carry the key alone.
     */
    cacheBreakpoints?: number[]
    emitBufferedOutput?: boolean
    mode: RoutingMode
    modelConfig: ModelConfig
    onVisibleReasoningDelta?: (delta: string) => Promise<void>
    onVisibleTextDelta?: (delta: string) => Promise<void>
    // Fired once per inference attempt, before any delta. `callInferenceWithRetry`
    // re-issues the same iteration, and tool-call indexes restart at 0 on every
    // attempt, so a consumer correlating fragments must reset on this boundary
    // rather than accumulate across the run.
    onInferenceAttempt?: (attempt: { invocationId: string }) => void
    /**
     * The model's discovered limits, as its connector reports them once the
     * call's route is resolved — Kimi's `maxInputTokens`, the Ledger
     * catalogue's output ceiling. The loop sizes its window from them.
     */
    onModelCapabilities?: (capabilities: { maxInputTokens?: number; maxOutputTokens?: number }) => void
    // Synchronous by contract: a document stream must never make the provider
    // read loop wait on Postgres. Consumers enqueue and return.
    onToolCallDelta?: (event: {
      id: string
      index: number
      invocationId: string
      text: string
      toolName: string
    }) => void
    organizationId: string
    prepareMessages?: PrepareProviderMessages
    profileId?: string
    responseFormat?: JsonObjectResponseFormat
    reasoningEffort?: ProviderReasoningEffort
    requestHeadersForProvider?: ProviderRequestHeadersResolver
    routeSource: 'direct' | 'routing-profile'
    subscription?: StageSubscriptionBinding | null
    // Aborts the in-flight provider request. Used by cooperative cancellation
    // while a document is streaming, where waiting for the turn to end would
    // mean watching the rest of a document the user already stopped.
    signal?: AbortSignal
    stage: RouteStage
    stageIndex: number
    stream: boolean
    // Sets an explicit operational ceiling for bounded utility work. Main
    // conversational calls leave this absent and rely on provider defaults.
    maxOutputTokensOverride?: number
    toolChoice?: 'auto' | 'none' | 'required'
    tools?: ToolSchemaDescriptor[]
    upstream: CandidateOutput[]
  },
): Promise<StageExecutionSuccess> => {
  const startedAt = Date.now()
  const requestId = input.actorContext.actionContext.requestId
  const correlationId = input.actorContext.actionContext.correlationId
  const step = resolveStepMetadata(input.mode, input.stage, input.stageIndex)
  const operationType = resolveOperationType(input.stage)
  const messages = buildVisibleStageMessages(input.baseMessages, input.upstream)
  // The one key a prompt has: deep.agent's, over the model, the sorted tool
  // names and the anchor `buildModelPrompt` puts first.
  const toolNames = (input.tools ?? []).map((tool) => tool.toolName)
  const anchor = input.baseMessages[0]
  const cacheKey = anchor ? promptCacheKey(input.stage.model ?? '', toolNames, anchor) : undefined

  let providerConfig: ResolvedProviderConfig | null = null
  let service: ReturnType<typeof createInferenceService> | null = null

  try {
    providerConfig = await resolveStageProviderConfig(prisma, {
      modelConfig: input.modelConfig,
      organizationId: input.organizationId,
      providerKey: input.stage.provider,
      requestedModel: input.stage.model,
      routeSource: input.routeSource,
      subscription: input.subscription ?? null,
    })
    const requestHeaders =
      await input.requestHeadersForProvider?.(providerConfig)

    // The pair's request shape decides the lane before anything else: a pair
    // the organisation put on Anthropic Messages speaks that protocol to
    // Ledger's `/v1/:serviceId/messages` whatever its service id. Otherwise a
    // compiled adapter, and for Ledger's other arbitrary service ids — every
    // one of them served on `chat/completions` — the generic OpenAI-compatible
    // connector.
    const runtimeProvider =
      (providerConfig.requestShape === 'anthropic-messages' ? 'anthropic-messages' : null)
      ?? resolveRuntimeProvider(providerConfig.providerKey)
      ?? (
        providerConfig.connectorKind === 'openai-compatible'
        || isLedgerEndpoint(providerConfig.baseUrl)
          ? 'openai-compatible'
          : null
      )
    if (!runtimeProvider) {
      throw new Error(`Provider ${providerConfig.providerKey} is not runnable`)
    }
    // The Messages protocol requires `max_tokens`; through Ledger that is the
    // catalogue's advertised ceiling, never a Nessie verbosity policy.
    const messagesShape = runtimeProvider === 'kimi' || runtimeProvider === 'anthropic-messages'
    // Where the markers go is the lane's shape, decided once by deep.agent's
    // plan over the layout's breakpoints and key: the Messages lanes render
    // block breakpoints, the OpenAI-shaped lanes carry the key alone.
    const markers = cacheKey === undefined ? { shape: 'none' as const } : cacheMarkerPlan({
      cacheBreakpoints: input.cacheBreakpoints ?? [],
      messages: input.baseMessages,
      promptCacheKey: () => cacheKey,
      segments: [],
    }, providerConfig.model, toolNames, requestShapeOf(runtimeProvider))
    const cacheMarkers = {
      ...(cacheKey === undefined ? {} : { promptCacheKey: cacheKey }),
      ...(markers.shape === 'anthropic-messages' && markers.breakpoints.length > 0
        ? { cacheBreakpoints: markers.breakpoints }
        : {}),
    }

    const serviceConfig: ModelProviderConfig = {
      apiKey: providerConfig.apiKey,
      baseUrl: providerConfig.baseUrl,
      ...(providerConfig.extraHeaders
        ? { extraHeaders: providerConfig.extraHeaders }
        : {}),
      modelName: providerConfig.model,
      provider: runtimeProvider,
      serviceId: providerConfig.providerKey,
    }
    service = createInferenceService(serviceConfig)

    let outputText = ''
    let reasoningText = ''
    let invocation: InvocationRecord | undefined
    let toolCalls: ProviderToolCall[] = []
    let visibleReasoning = false
    // One attempt = one id. Retries re-enter this function, so this is exactly
    // the boundary a fragment consumer must reset on.
    const invocationId = randomUUID()
    const capabilities = await service.getCapabilities(providerConfig.model)
    let ledgerOutputTokens: number | undefined
    const ledgerBaseUrl = providerConfig.baseUrl
    if (messagesShape && ledgerBaseUrl && isLedgerEndpoint(ledgerBaseUrl) && providerConfig.model) {
      ledgerOutputTokens = await findLedgerModelOutputTokenCap({
        config: { apiKey: providerConfig.apiKey, baseUrl: ledgerBaseUrl },
        ledgerPublicUrl: new URL(ledgerBaseUrl).origin,
        model: providerConfig.model,
        provider: providerConfig.providerKey,
        ...(requestHeaders ? { requestHeaders } : {}),
      })
    }
    input.onModelCapabilities?.({
      ...(capabilities.effectiveSnapshot.maxInputTokens === undefined
        ? {}
        : { maxInputTokens: capabilities.effectiveSnapshot.maxInputTokens }),
      ...((ledgerOutputTokens ?? capabilities.effectiveSnapshot.maxOutputTokens) === undefined
        ? {}
        : { maxOutputTokens: ledgerOutputTokens ?? capabilities.effectiveSnapshot.maxOutputTokens }),
    })
    const maxOutputTokens = resolveStageOutputTokens({
      capabilityMaxOutputTokens: ledgerOutputTokens ?? capabilities.effectiveSnapshot.maxOutputTokens,
      requiresProviderOutputLimit: messagesShape,
      requestedMaxOutputTokens: input.maxOutputTokensOverride,
    })
    if (messagesShape && maxOutputTokens === undefined) {
      // Kept in the words `error-classification.ts` reads as transient. Through
      // Ledger the cause is a catalogue entry without `max_output_tokens`, which
      // the message names so the fix (publish it on the Ledger model) is plain.
      throw new Error(
        `${providerConfig.providerKey} model metadata is temporarily unavailable: `
        + `no max_output_tokens is published for ${providerConfig.model}, and the Messages protocol requires one`,
      )
    }
    const providerMessages = input.prepareMessages
      ? await input.prepareMessages(messages, { supportsVision: capabilities.effectiveSnapshot.supportsVision })
      : messages
    input.onInferenceAttempt?.({ invocationId })
    if (input.stream) {
      const source = service.stream?.({
        actorContext: input.actorContext,
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
        messages: providerMessages,
        model: providerConfig.model,
        ...cacheMarkers,
        responseFormat: input.responseFormat,
        reasoningEffort: input.reasoningEffort,
        requestId,
        requestHeaders,
        signal: input.signal,
        temperature: input.modelConfig.temperature,
        tools: input.tools,
        toolChoice: input.toolChoice,
      })
      if (!source) {
        throw new Error(`Provider ${providerConfig.providerKey} does not support streaming`)
      }

      let next = await source.next()
      while (!next.done) {
        if (next.value.type === 'reasoning_text.delta') {
          if (next.value.text) {
            visibleReasoning = true
            reasoningText += next.value.text
          }
          if (next.value.text && input.onVisibleReasoningDelta) {
            await input.onVisibleReasoningDelta(next.value.text)
          }
        }
        if (next.value.type === 'output_text.delta') {
          outputText += next.value.text
          if (next.value.text && input.onVisibleTextDelta) {
            await input.onVisibleTextDelta(next.value.text)
          }
        }
        if (next.value.type === 'tool_call.delta' && next.value.text) {
          input.onToolCallDelta?.({
            id: next.value.id,
            index: next.value.index,
            invocationId,
            text: next.value.text,
            toolName: next.value.toolName,
          })
        }
        next = await source.next()
      }
      outputText = next.value.outputText
      reasoningText = next.value.reasoningText ?? reasoningText
      invocation = next.value.invocations.at(-1)
      toolCalls = next.value.toolCalls
    } else {
      const result = await service.run({
        actorContext: input.actorContext,
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }),
        messages: providerMessages,
        model: providerConfig.model,
        ...cacheMarkers,
        responseFormat: input.responseFormat,
        reasoningEffort: input.reasoningEffort,
        requestId,
        requestHeaders,
        signal: input.signal,
        temperature: input.modelConfig.temperature,
        tools: input.tools,
        toolChoice: input.toolChoice,
      })
      outputText = result.outputText
      reasoningText = result.reasoningText ?? ''
      invocation = result.invocations.at(-1)
      toolCalls = result.toolCalls
      if (outputText && input.emitBufferedOutput && input.onVisibleTextDelta) {
        await input.onVisibleTextDelta(outputText)
      }
    }

    if (!input.allowEmptySuccess && !outputText.trim() && toolCalls.length === 0) {
      throw new Error(`Stage ${input.stage.id} produced no content`)
    }
    if (!invocation) {
      throw new Error(`Stage ${input.stage.id} produced no invocation record`)
    }

    const enrichedInvocation: InvocationRecord = {
      ...invocation,
      correlationId: correlationId ?? invocation.correlationId,
      latencyMs: Math.max(invocation.latencyMs, Date.now() - startedAt),
      metadata: {
        ...(invocation.metadata ?? {}),
        // Why the provider stopped, as it said it: the one fact that tells a
        // turn the model ended from one the connector cut short, readable off
        // the ledger row long after the stream is gone.
        ...(invocation.finishReason ? { finishReason: invocation.finishReason } : {}),
        profileId: input.profileId,
        routeSource: input.routeSource,
        routingMode: input.mode,
        responseEmpty: !outputText.trim() && toolCalls.length === 0,
        stageId: input.stage.id,
        stageRole: input.stage.role,
        step,
        ...(visibleReasoning ? { visibleReasoning: true } : {}),
      },
      operationType,
      provider: providerConfig.providerKey,
      requestId,
    }

    return {
      candidate: {
        finishReason: enrichedInvocation.finishReason,
        invocationIds: [enrichedInvocation.invocationId],
        metadata: enrichedInvocation.metadata,
        outputText,
        stageId: input.stage.id,
        stageRole: input.stage.role,
        toolCalls:
          toolCalls.length > 0
            ? toolCalls.map((toolCall) => ({
                arguments: toolCall.arguments,
                toolName: toolCall.toolName,
              }))
            : undefined,
      },
      invocation: enrichedInvocation,
      reasoningText,
      toolCalls,
    }
  } catch (error) {
    // Convert here, where the signal is still in scope. Below this point the
    // error is re-wrapped and only its message survives, which is not enough to
    // tell a deliberate cancellation from a transient provider failure.
    if (input.signal?.aborted) {
      throw new InferenceAbortedError(error)
    }
    const maybeInvocation =
      isObject(error) && 'invocation' in error && isObject(error.invocation)
        ? (error.invocation as InvocationRecord)
        : undefined

    const invocation: InvocationRecord | undefined = providerConfig
      ? {
          ...(maybeInvocation ?? {
            finishReason: 'error',
            invocationId: randomUUID(),
            latencyMs: Math.max(0, Date.now() - startedAt),
            model: providerConfig.model,
            operationType,
            provider: providerConfig.providerKey,
            requestId,
            usage: {},
          }),
          correlationId: correlationId ?? maybeInvocation?.correlationId,
          latencyMs: Math.max(
            maybeInvocation?.latencyMs ?? 0,
            Math.max(0, Date.now() - startedAt),
          ),
          metadata: {
            ...(maybeInvocation?.metadata ?? {}),
            errorMessage: toErrorMessage(error),
            profileId: input.profileId,
            routeSource: input.routeSource,
            routingMode: input.mode,
            stageId: input.stage.id,
            stageRole: input.stage.role,
            step,
          },
          operationType,
          provider: providerConfig.providerKey,
          requestId,
        }
      : undefined

    throw createStageFailure(toErrorMessage(error), {
      invocation,
      providerFailure: providerFailureDetails(error),
      // Signing the call as the requester failed on them, not on the model.
      requesterIdentityRefused: isRequesterIdentityRefusal(error),
      stageId: input.stage.id,
    })
  } finally {
    service?.close()
  }
}
