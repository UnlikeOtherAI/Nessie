import type {
  ModelCapabilitySnapshot,
  ModelProviderConfig,
  ModelProviderName,
  NormalizedFinishReason,
  ProviderConnector,
  ProviderInvocationRequest,
  ProviderInvocationResult,
  ProviderStreamEvent,
} from '../types.js'
import {
  createInvocationRecord,
  nowIso,
  providerError,
  providerHttpError,
} from './connector-invocations.js'
import {
  collectAnthropicStream,
  nativeToolCallsFromContent,
  normalizeAnthropicFinishReason,
  type AnthropicMessagesResponse,
  usageFromAnthropic,
} from './kimi-anthropic-protocol.js'
import { toAnthropicPayload } from './kimi-messages.js'
import { createBaseSnapshot } from './model-capabilities.js'
import { isLedgerEndpoint } from '../../ledger-identity.js'
import { pinnedFetch, type SafeFetchOptions } from '../../url-safety.js'

/**
 * One connector for every provider that speaks the Anthropic Messages
 * protocol: Kimi's coding endpoint and Claude through Ledger's
 * `/v1/:serviceId/messages` route. A lane names the provider, its defaults
 * and what only it has — Kimi discovers its own model metadata on a direct
 * base URL; through Ledger the stage reads the catalogue's ceiling instead.
 *
 * The request carries `cache_control` breakpoints whenever it has a prompt
 * cache key (`toAnthropicPayload`), which is what makes a Claude model behind
 * Ledger read its prefix back from the provider's cache.
 *
 * Every dial goes through the pinned egress transport (`pinnedFetch`), as the
 * Ledger decision client's does: the host is vetted and the socket pinned to
 * the addresses that were vetted. `transport` is the same seam that client
 * has, for a test to answer the resolution and the wire.
 */
export type MessagesConnectorOptions = {
  transport?: SafeFetchOptions
}
export type MessagesLane = {
  provider: Extract<ModelProviderName, 'kimi' | 'anthropic-messages'>
  displayName: string
  defaultBaseUrl: string
  defaultModel?: string
  missingKeyMessage: string
  /** Whether a user turn's images are sent as image blocks. */
  supportsVision: boolean
  /** The lane's own metadata read on a direct base URL, where it has one. */
  discoverCapability?: (input: {
    baseUrl: string
    headers: Record<string, string>
    model: string
  }) => Promise<{ maxInputTokens?: number; maxOutputTokens?: number }>
}

const nativeToolChoice = (request: ProviderInvocationRequest): Record<string, unknown> => {
  if (!request.tools?.length || !request.toolChoice) return {}
  const choice = request.toolChoice
  return { tool_choice: typeof choice === 'object'
    ? { type: 'tool', name: choice.function.name }
    : { type: choice === 'required' ? 'any' : choice } }
}

export const createMessagesConnector = (
  lane: MessagesLane,
  config: ModelProviderConfig,
  options: MessagesConnectorOptions = {},
): ProviderConnector => {
  if (!config.apiKey) {
    throw new Error(lane.missingKeyMessage)
  }

  const baseUrl = config.baseUrl ?? lane.defaultBaseUrl
  const ledgerRouted = isLedgerEndpoint(baseUrl)
  const headers: Record<string, string> = ledgerRouted
    ? {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
        'anthropic-version': '2023-06-01',
      }
    : {
        'Content-Type': 'application/json',
        'x-api-key': config.apiKey,
        'anthropic-version': '2023-06-01',
      }

  const resolveChatModel = (model?: string): string | undefined =>
    model ?? config.modelName ?? lane.defaultModel

  const requireModel = (model?: string): string => {
    const resolved = resolveChatModel(model)
    if (!resolved) throw new Error(`${lane.displayName} needs a model name on every request`)
    return resolved
  }

  const invokeRequest = async (
    body: Record<string, unknown>,
    requestHeaders?: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<Response> => {
    const path = ledgerRouted ? '/messages' : '/v1/messages'
    const response = await pinnedFetch(`${baseUrl}${path}`, {
      body: JSON.stringify(body),
      headers: { ...requestHeaders, ...headers },
      method: 'POST',
      signal,
    }, options.transport)

    if (!response.ok) {
      throw await providerHttpError({
        ledgerRouted,
        operation: 'chat',
        provider: lane.provider,
        response,
      })
    }

    return response
  }

  const requestBody = (request: ProviderInvocationRequest, model: string, stream: boolean): Record<string, unknown> => {
    // A key or a breakpoint list says the caller laid the prompt out for the
    // cache; the layout's breakpoints ride as given.
    const payload = toAnthropicPayload(request.messages, request.tools, {
      breakpoints: request.cacheBreakpoints,
      cache: Boolean(request.promptCacheKey) || Boolean(request.cacheBreakpoints?.length),
      vision: lane.supportsVision,
    })
    // Without a stream, thinking is off outright; with one it is off only where
    // the answer must be a plain text or a tool call, and otherwise the
    // provider's own default stands, which is how the reasoning text streams.
    const thinkingDisabled = !stream
      || request.reasoningEffort === 'none' || request.responseFormat !== undefined
      || request.toolChoice === 'required' || typeof request.toolChoice === 'object'
    return {
      ...(request.maxOutputTokens === undefined ? {} : { max_tokens: request.maxOutputTokens }),
      ...payload,
      ...nativeToolChoice(request),
      model,
      ...(stream ? { stream: true } : {}),
      ...(thinkingDisabled ? { thinking: { type: 'disabled' } } : {}),
      temperature: request.temperature,
    }
  }

  const failure = (error: unknown, request: ProviderInvocationRequest, model: string, startedAt: number) =>
    providerError({
      cause: error,
      correlationId: request.correlationId,
      latencyMs: Date.now() - startedAt,
      metadata: request.metadata,
      model,
      operationType: 'chat',
      provider: lane.provider,
      requestId: request.requestId,
    })

  return {
    provider: lane.provider,

    async checkHealth() {
      return {
        checkedAt: nowIso(),
        message: `${lane.displayName} connector does not expose a safe built-in health probe`,
        status: 'unknown',
      }
    },

    close(): void {
      // Stateless HTTP connector.
    },

    async fetchCompletion(
      body: Record<string, unknown>,
      requestHeaders?: Record<string, string>,
    ): Promise<Response> {
      return invokeRequest(body, requestHeaders)
    },

    async getModelCapabilities(model: string): Promise<ModelCapabilitySnapshot> {
      // Through Ledger the catalogue is the stage's to read; a direct lane
      // asks its own endpoint when it has one.
      const capability = !ledgerRouted && lane.discoverCapability
        ? await lane.discoverCapability({ baseUrl, headers: { ...headers }, model })
        : {}
      return {
        ...createBaseSnapshot({
          model,
          provider: lane.provider,
          structuredOutputMode: 'prompt-json',
          supportsEmbeddings: false,
          supportsVision: lane.supportsVision,
          systemPromptMode: 'native',
          toolCallingMode: 'native',
          toolResultMode: 'native-tool-message',
        }),
        ...capability,
        source: capability.maxOutputTokens === undefined ? 'static' : 'live',
      }
    },

    async getProviderMeta() {
      return {
        displayName: lane.displayName,
        provider: lane.provider,
        supportsModelDiscovery: false,
      }
    },

    async invoke(
      request: ProviderInvocationRequest,
    ): Promise<ProviderInvocationResult> {
      const startedAt = Date.now()
      const model = requireModel(request.model)

      try {
        const response = await invokeRequest(
          requestBody(request, model, false), request.requestHeaders, request.signal,
        )

        const parsed = (await response.json()) as AnthropicMessagesResponse
        const outputText = (parsed.content ?? [])
          .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
          .map((block) => block.text)
          .join('')
        const toolCalls = nativeToolCallsFromContent(parsed.content)
        const baseFinishReason = normalizeAnthropicFinishReason(parsed.stop_reason)
        const finishReason: NormalizedFinishReason | undefined =
          toolCalls.length > 0 ? 'tool-call' : baseFinishReason
        const usage = usageFromAnthropic(parsed.usage)

        return {
          finishReason,
          invocation: createInvocationRecord({
            correlationId: request.correlationId,
            finishReason,
            latencyMs: Date.now() - startedAt,
            metadata: request.metadata,
            model,
            operationType: 'chat',
            provider: lane.provider,
            requestId: request.requestId,
            usage,
          }),
          outputText,
          toolCalls,
        }
      } catch (error) {
        throw failure(error, request, model, startedAt)
      }
    },

    async listModels(): Promise<ModelCapabilitySnapshot[]> {
      return []
    },

    async *stream(
      request: ProviderInvocationRequest,
    ): AsyncGenerator<ProviderStreamEvent, ProviderInvocationResult, undefined> {
      const startedAt = Date.now()
      const model = requireModel(request.model)

      try {
        const response = await invokeRequest(
          requestBody(request, model, true), request.requestHeaders, request.signal,
        )

        const stream = collectAnthropicStream(response)
        let next = await stream.next()
        while (!next.done) {
          yield next.value
          next = await stream.next()
        }

        const { outputText, reasoningText, toolCalls } = next.value
        const finishReason: NormalizedFinishReason | undefined =
          toolCalls.length > 0 ? 'tool-call' : next.value.finishReason

        return {
          finishReason,
          invocation: createInvocationRecord({
            correlationId: request.correlationId,
            finishReason,
            latencyMs: Date.now() - startedAt,
            metadata: request.metadata,
            model,
            operationType: 'chat',
            provider: lane.provider,
            requestId: request.requestId,
            usage: next.value.usage,
          }),
          outputText,
          reasoningText,
          toolCalls,
        }
      } catch (error) {
        throw failure(error, request, model, startedAt)
      }
    },
  }
}

/**
 * Claude, and any other model Ledger serves on `/v1/:serviceId/messages`. The
 * `max_tokens` the protocol requires is the catalogue's advertised ceiling,
 * read by the stage (`findLedgerModelOutputTokenCap`), never a policy here.
 */
export const createAnthropicMessagesConnector = (
  config: ModelProviderConfig,
  options: MessagesConnectorOptions = {},
): ProviderConnector => createMessagesConnector({
  defaultBaseUrl: 'https://api.anthropic.com',
  displayName: 'Anthropic Messages',
  missingKeyMessage: 'The Anthropic Messages lane has no API key (NESSIE_MODEL_API_KEY)',
  provider: 'anthropic-messages',
  supportsVision: true,
}, config, options)
