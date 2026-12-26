import { serializeProviderWire } from './provider-wire.js'
import { fetchKimiModelList, kimiModelCapacity } from './kimi-model-catalog.js'
import type {
  ModelCapabilitySnapshot,
  ModelProviderConfig,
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
} from './anthropic-protocol.js'
import { toAnthropicPayload } from './anthropic-messages.js'
import { createBaseSnapshot } from './model-capabilities.js'
import { isLedgerEndpoint } from '../../ledger-identity.js'
import { safeFetch } from '../../url-safety.js'
import { inferenceDispatcherTimeouts, inferenceTransport } from '../inference-transport.js'

const DEFAULT_KIMI_MODEL = 'kimi-for-coding'
const DEFAULT_KIMI_BASE_URL = 'https://api.kimi.com/coding'

const nativeToolChoice = (request: ProviderInvocationRequest): Record<string, unknown> => {
  if (!request.tools?.length || !request.toolChoice) return {}
  const choice = request.toolChoice
  return { tool_choice: typeof choice === 'object'
    ? { type: 'tool', name: choice.function.name }
    : { type: choice === 'required' ? 'any' : choice } }
}

export const createKimiConnector = (
  config: ModelProviderConfig,
): ProviderConnector => {
  if (!config.apiKey) {
    throw new Error('KIMI_API_KEY is not set')
  }

  const baseUrl = config.baseUrl ?? DEFAULT_KIMI_BASE_URL
  const ledgerRouted = isLedgerEndpoint(baseUrl)
  const pinnedTransport = !ledgerRouted && config.pinEgress === true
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

  const resolveChatModel = (model?: string): string =>
    model ?? config.modelName ?? DEFAULT_KIMI_MODEL

  // Kimi serves K2.8 when K3 thinking is disabled. Keep the chosen K3 model
  // for every transport mode; the lowest supported effort replaces none.
  const thinkingForRequest = (model: string, request: ProviderInvocationRequest) => {
    if (!ledgerRouted && (model === 'k3' || model === 'k3-256k')) {
      const effort = request.reasoningEffort === 'none' ? 'low'
        : request.reasoningEffort === 'low' ? 'low'
          : 'high'
      return { thinking: { type: 'enabled' }, reasoning_effort: effort }
    }
    if (!ledgerRouted && model === 'kimi-for-coding' && request.reasoningEffort
      && request.reasoningEffort !== 'none') {
      return { thinking: { type: 'enabled' }, reasoning_effort: request.reasoningEffort === 'low' ? 'low' : 'high' }
    }
    return request.reasoningEffort === 'none' || request.responseFormat
      || request.toolChoice === 'required' || typeof request.toolChoice === 'object'
      ? { thinking: { type: 'disabled' } } : {}
  }

  const snapshotForModel = (
    model: string, capacity: { maxInputTokens?: number; maxOutputTokens?: number }, live: boolean,
  )
    : ModelCapabilitySnapshot => ({
    ...createBaseSnapshot({ model, provider: 'kimi', structuredOutputMode: 'prompt-json',
      supportsEmbeddings: false, supportsVision: false, systemPromptMode: 'native',
      toolCallingMode: 'native', toolResultMode: 'native-tool-message' }),
    ...capacity, source: live ? 'live' : 'static',
  })

  const invokeRequest = async (
    body: Record<string, unknown>,
    requestHeaders?: Record<string, string>,
    signal?: AbortSignal,
    invocation?: ProviderInvocationRequest,
  ): Promise<Response> => {
    const path = ledgerRouted ? '/messages' : '/v1/messages'
    const init: RequestInit = {
      body: invocation ? serializeProviderWire(invocation, body, 'messages') : JSON.stringify(body),
      headers: { ...requestHeaders, ...headers },
      method: 'POST',
      signal,
    }
    // The idle-limit transport: a slow model is cut off only by the run's idle limit.
    const response = pinnedTransport
      ? await safeFetch(
        new URL(path.replace(/^\//, ''), `${baseUrl.replace(/\/+$/, '')}/`),
        init,
        {
          credentialsPresent: true,
          dispatcherTimeouts: inferenceDispatcherTimeouts(),
          maxRedirects: 0,
        },
      )
      : await inferenceTransport.fetch(`${baseUrl}${path}`, init)

    if (!response.ok) {
      throw await providerHttpError({
        ledgerRouted,
        operation: 'chat',
        provider: 'kimi',
        response,
      })
    }

    return response
  }

  return {
    provider: 'kimi',

    async checkHealth() {
      return {
        checkedAt: nowIso(),
        message: 'Kimi connector does not expose a safe built-in health probe',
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
      if (ledgerRouted) return snapshotForModel(model, {}, false)
      const rows = await fetchKimiModelList(baseUrl, headers)
      const row = rows.find((entry) => entry.model === model)
      if (!row) throw new Error('Kimi configured model was not found in model metadata')
      return snapshotForModel(model, kimiModelCapacity(row), row.availability === 'listed')
    },

    async getProviderMeta() {
      return {
        displayName: 'Kimi (for coding)',
        provider: 'kimi' as const,
        supportsModelDiscovery: !ledgerRouted,
      }
    },

    async invoke(
      request: ProviderInvocationRequest,
    ): Promise<ProviderInvocationResult> {
      const startedAt = Date.now()
      const model = resolveChatModel(request.model)
      const payload = toAnthropicPayload(request.messages, request.tools, {
        cache: Boolean(request.promptCacheKey), replayReasoning: true,
      })

      try {
        const response = await invokeRequest({
          ...(request.maxOutputTokens === undefined ? {} : { max_tokens: request.maxOutputTokens }),
          ...payload,
          ...nativeToolChoice(request),
          model,
          ...thinkingForRequest(model, request),
          temperature: request.temperature,
        }, request.requestHeaders, request.signal, request)

        const parsed = (await response.json()) as AnthropicMessagesResponse
        const rawText = (parsed.content ?? [])
          .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
          .map((block) => block.text)
          .join('')
        const outputText = rawText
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
            provider: 'kimi',
            requestId: request.requestId,
            usage,
          }),
          outputText,
          toolCalls,
        }
      } catch (error) {
        throw providerError({
          cause: error,
          correlationId: request.correlationId,
          latencyMs: Date.now() - startedAt,
          metadata: request.metadata,
          model,
          operationType: 'chat',
          provider: 'kimi',
          requestId: request.requestId,
        })
      }
    },

    async listModels(): Promise<ModelCapabilitySnapshot[]> {
      if (ledgerRouted) return []
      const rows = await fetchKimiModelList(baseUrl, headers)
      return rows.map((row) => snapshotForModel(row.model, kimiModelCapacity(row), row.availability === 'listed'))
    },

    async *stream(
      request: ProviderInvocationRequest,
    ): AsyncGenerator<ProviderStreamEvent, ProviderInvocationResult, undefined> {
      const startedAt = Date.now()
      const model = resolveChatModel(request.model)
      const payload = toAnthropicPayload(request.messages, request.tools, {
        cache: Boolean(request.promptCacheKey), replayReasoning: true,
      })

      try {
        const response = await invokeRequest({
          ...(request.maxOutputTokens === undefined ? {} : { max_tokens: request.maxOutputTokens }),
          ...payload,
          ...nativeToolChoice(request),
          model,
          stream: true,
          ...thinkingForRequest(model, request),
          temperature: request.temperature,
        }, request.requestHeaders, request.signal, request)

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
            provider: 'kimi',
            requestId: request.requestId,
            usage: next.value.usage,
          }),
          outputText,
          reasoningText,
          toolCalls,
        }
      } catch (error) {
        throw providerError({
          cause: error,
          correlationId: request.correlationId,
          latencyMs: Date.now() - startedAt,
          metadata: request.metadata,
          model,
          operationType: 'chat',
          provider: 'kimi',
          requestId: request.requestId,
        })
      }
    },
  }
}
