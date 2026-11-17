import type {
  ModelCapabilitySnapshot,
  ModelProviderConfig,
  NormalizedFinishReason,
  ProviderConnector,
  ProviderInvocationRequest,
  ProviderInvocationResult,
  ProviderMessage,
  ProviderStreamEvent,
} from '../types.js'
import { inferenceTransport } from '../inference-transport.js'
import { createInvocationRecord, nowIso, providerError, providerHttpError } from './connector-invocations.js'
import {
  collectAnthropicStream,
  nativeToolCallsFromContent,
  normalizeAnthropicFinishReason,
  type AnthropicMessagesResponse,
  usageFromAnthropic,
} from './kimi-anthropic-protocol.js'
import { toAnthropicPayload } from './kimi-messages.js'
import { createBaseSnapshot } from './model-capabilities.js'
import { serializeProviderWire } from './provider-wire.js'

/**
 * Claude through Ledger's `anthropic` service, which speaks only Anthropic's
 * Messages API. Every call goes to Ledger (`<ledger>/v1/anthropic/messages`),
 * which meters, bills and forwards it; this connector never holds a provider
 * key.
 *
 * What differs from the Messages wire Kimi shares (`kimi.ts`), for the
 * current Claude models (Haiku 5.5, Sonnet 5.5, Opus 5.5, Fable 5.2):
 *
 * - **Thinking cannot be switched off** on Opus and Fable, and
 *   `{type: "disabled"}` is a 400 on Sonnet 5.5. The `thinking` field is never
 *   sent (adaptive is the default); depth is `output_config.effort`, which
 *   every one of them takes from `low` to `max`. An agent at `none` runs at
 *   `low`.
 * - **Earlier thinking is not replayed.** A Claude thinking block is valid
 *   only with its signature and only while everything before it is unchanged.
 *   Nessie keeps reasoning as text, so every block is left out, which
 *   Anthropic documents as an accepted history; the model reasons afresh each
 *   turn and the request can never be refused for an edited history.
 * - **No forced tool choice** (`any` / a named tool is a 400): a required or
 *   named choice is sent as `auto`, with the tools still offered.
 * - **No sampling parameters** (`temperature` is a 400 or ignored).
 * - **`max_tokens` is mandatory.** The run's admitted output capacity is
 *   used; with none, the 128,000 tokens every current Claude model can write.
 */

const ANTHROPIC_VERSION = '2023-06-01'
// The output limit Anthropic documents for every current Claude model.
// https://platform.claude.com/docs/en/about-claude/models/overview
const CLAUDE_MAX_OUTPUT_TOKENS = 128_000

const withoutReplayedThinking = (messages: ProviderMessage[]): ProviderMessage[] =>
  messages.map((message) => {
    if (message.role !== 'assistant' || !message.reasoning) return message
    const { reasoning: _reasoning, ...rest } = message
    return rest
  })

const claudeToolChoice = (request: ProviderInvocationRequest): Record<string, unknown> => {
  if (!request.tools?.length || !request.toolChoice) return {}
  return { tool_choice: { type: request.toolChoice === 'none' ? 'none' : 'auto' } }
}

const claudeEffort = (request: ProviderInvocationRequest): Record<string, unknown> =>
  request.reasoningEffort === undefined ? {}
    : { output_config: { effort: request.reasoningEffort === 'none' ? 'low' : request.reasoningEffort } }

export const createLedgerClaudeConnector = (config: ModelProviderConfig): ProviderConnector => {
  const baseUrl = config.baseUrl ?? ''
  const provider = config.provider
  const headers: Record<string, string> = {
    ...(config.extraHeaders ?? {}),
    Authorization: `Bearer ${config.apiKey ?? ''}`,
    'Content-Type': 'application/json',
    'anthropic-version': ANTHROPIC_VERSION,
  }
  const modelFor = (model?: string): string => {
    const resolved = model ?? config.modelName
    if (!resolved) throw new Error('Claude through Ledger needs a model')
    return resolved
  }

  const snapshotForModel = (model: string): ModelCapabilitySnapshot => createBaseSnapshot({
    model, provider, structuredOutputMode: 'prompt-json', supportsEmbeddings: false, supportsVision: false,
    systemPromptMode: 'native', toolCallingMode: 'native', toolResultMode: 'native-tool-message',
  })

  const body = (request: ProviderInvocationRequest, model: string, stream: boolean): Record<string, unknown> => ({
    model,
    max_tokens: request.maxOutputTokens ?? CLAUDE_MAX_OUTPUT_TOKENS,
    ...toAnthropicPayload(withoutReplayedThinking(request.messages), request.tools, {
      cache: Boolean(request.promptCacheKey),
    }),
    ...claudeToolChoice(request),
    ...claudeEffort(request),
    ...(stream ? { stream: true } : {}),
  })

  const post = async (payload: Record<string, unknown>, requestHeaders?: Record<string, string>,
    signal?: AbortSignal, invocation?: ProviderInvocationRequest): Promise<Response> => {
    // The idle-limit transport: a slow model is cut off only by the run's idle limit.
    const response = await inferenceTransport.fetch(`${baseUrl}/messages`, {
      body: invocation ? serializeProviderWire(invocation, payload, 'messages') : JSON.stringify(payload),
      headers: { ...requestHeaders, ...headers },
      method: 'POST',
      signal,
    })
    if (!response.ok) {
      throw await providerHttpError({ ledgerRouted: true, operation: 'chat', provider, response })
    }
    return response
  }

  const failure = (request: ProviderInvocationRequest, model: string, startedAt: number, error: unknown) =>
    providerError({
      cause: error, correlationId: request.correlationId, latencyMs: Date.now() - startedAt,
      metadata: request.metadata, model, operationType: 'chat', provider, requestId: request.requestId,
    })

  return {
    provider,

    async checkHealth() {
      return { checkedAt: nowIso(), message: 'Claude through Ledger has no safe built-in health probe', status: 'unknown' }
    },

    close(): void {
      // Stateless HTTP connector.
    },

    async fetchCompletion(payload, requestHeaders) {
      return post(payload, requestHeaders)
    },

    async getModelCapabilities(model: string) {
      return snapshotForModel(model)
    },

    async getProviderMeta() {
      return { displayName: 'Claude', provider, supportsModelDiscovery: false }
    },

    async invoke(request: ProviderInvocationRequest): Promise<ProviderInvocationResult> {
      const startedAt = Date.now()
      const model = modelFor(request.model)
      try {
        const response = await post(body(request, model, false), request.requestHeaders, request.signal, request)
        const parsed = (await response.json()) as AnthropicMessagesResponse
        const outputText = (parsed.content ?? [])
          .filter((block): block is { type: 'text'; text: string } => block.type === 'text')
          .map((block) => block.text)
          .join('')
        const toolCalls = nativeToolCallsFromContent(parsed.content)
        const finishReason: NormalizedFinishReason | undefined =
          toolCalls.length > 0 ? 'tool-call' : normalizeAnthropicFinishReason(parsed.stop_reason)
        return {
          finishReason,
          invocation: createInvocationRecord({
            correlationId: request.correlationId, finishReason, latencyMs: Date.now() - startedAt,
            metadata: request.metadata, model, operationType: 'chat', provider, requestId: request.requestId,
            usage: usageFromAnthropic(parsed.usage),
          }),
          outputText,
          toolCalls,
        }
      } catch (error) {
        throw failure(request, model, startedAt, error)
      }
    },

    async listModels(): Promise<ModelCapabilitySnapshot[]> {
      return []
    },

    async *stream(request: ProviderInvocationRequest): AsyncGenerator<ProviderStreamEvent, ProviderInvocationResult, undefined> {
      const startedAt = Date.now()
      const model = modelFor(request.model)
      try {
        const response = await post(body(request, model, true), request.requestHeaders, request.signal, request)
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
            correlationId: request.correlationId, finishReason, latencyMs: Date.now() - startedAt,
            metadata: request.metadata, model, operationType: 'chat', provider, requestId: request.requestId,
            usage: next.value.usage,
          }),
          outputText,
          reasoningText,
          toolCalls,
        }
      } catch (error) {
        throw failure(request, model, startedAt, error)
      }
    },
  }
}
