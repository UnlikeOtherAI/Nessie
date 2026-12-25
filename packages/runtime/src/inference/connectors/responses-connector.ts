import { mapMessagesToResponses, mapToolsToResponses } from '../responses-input.js'
import { serializeProviderWire } from './provider-wire.js'
import { rejectServerCodex } from './codex.js'
import { isLedgerEndpoint } from '../../ledger-identity.js'
import { safeFetch } from '../../url-safety.js'
import { inferenceDispatcherTimeouts, inferenceTransport } from '../inference-transport.js'
import type {
  ModelCapabilitySnapshot,
  ModelProviderConfig,
  ModelProviderName,
  ProviderConnector,
  ProviderEmbeddingBatchRequest,
  ProviderEmbeddingBatchResult,
  ProviderEmbeddingRequest,
  ProviderEmbeddingResult,
  ProviderHealthReport,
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
import { createBaseSnapshot } from './model-capabilities.js'
import {
  collectCodexStream,
  readCodexResponse,
  type CodexRequestBody,
} from './codex-responses-protocol.js'

/**
 * Shared Responses transport: personal OAuth subscriptions, and OpenAI through
 * Ledger (`ledger-openai.ts`), whose current models refuse function tools on
 * chat/completions.
 */
export const createResponsesConnector = (
  config: ModelProviderConfig,
  profile: {
    provider: Extract<ModelProviderName, 'codex-subscription' | 'grok-subscription' | 'openai'>
    baseUrl: string
    defaultModel: string
    displayName: string
    reasoningSummary: boolean
    /**
     * OpenAI's Responses API treats a function tool without `strict` as strict,
     * which rewrites every optional parameter as required. The model then fills
     * unused ones with "", 0 or false, and a tool that reads a present argument
     * as a request refuses the call: every `kb_page_read` of a Markdown file
     * failed that way. Nessie's schemas say what is optional, so OpenAI is told
     * to keep them as written, as the personal ChatGPT backend already is
     * (`executor/src/chatgpt-request.ts`).
     */
    nonStrictTools: boolean
  },
): ProviderConnector => {
  if (profile.provider === 'codex-subscription') rejectServerCodex()
  const PROVIDER = profile.provider
  const personal = PROVIDER !== 'openai'
  if (!config.apiKey) {
    throw new Error(personal
      ? `A personal ${profile.displayName} subscription credential is required`
      : `A ${profile.displayName} API key is required`)
  }
  const baseUrl = config.baseUrl ?? profile.baseUrl
  const ledgerRouted = isLedgerEndpoint(baseUrl)
  const headers = {
    ...(config.extraHeaders ?? {}),
    Authorization: `Bearer ${config.apiKey}`,
    'Content-Type': 'application/json',
  }

  const resolveModel = (model?: string): string =>
    model ?? config.modelName ?? profile.defaultModel

  const buildBody = (
    request: ProviderInvocationRequest,
    model: string,
    stream: boolean,
  ): CodexRequestBody => {
    const { input, instructions } = mapMessagesToResponses(request.messages, {
      vision: true,
    })
    // OpenAI checks input messages for a JSON instruction. Leading system
    // messages map to top-level instructions, outside that check.
    if (PROVIDER === 'openai' && request.responseFormat?.type === 'json_object') {
      input.unshift({ role: 'developer', content: [{ type: 'input_text', text: 'Return a JSON object.' }] })
    }
    const tools = mapToolsToResponses(request.tools)
      ?.map((tool) => (profile.nonStrictTools ? { ...tool, strict: false } : tool))
    return {
      input,
      ...(instructions ? { instructions } : {}),
      ...(request.maxOutputTokens ? { max_output_tokens: request.maxOutputTokens } : {}),
      model,
      // `summary` is what makes the backend stream reasoning text at all: the
      // Responses API emits `reasoning_summary_text.delta` only when asked,
      // so without it a Codex agent's thinking bubble stayed empty forever.
      // `none` leaves the backend's own default: a Codex model cannot switch
      // reasoning off, and the literal is rejected by older ones.
      ...(request.reasoningEffort === 'none'
        ? {}
        : request.reasoningEffort
          ? { reasoning: { effort: request.reasoningEffort,
            ...(profile.reasoningSummary ? { summary: 'auto' as const } : {}) } }
          : profile.reasoningSummary ? { reasoning: { summary: 'auto' as const } } : {}),
      // The backend must not retain this conversation: the transcript is
      // Nessie's, and a stored copy would put a team's content in a
      // person's ChatGPT history where its disclosure rules do not reach.
      store: false,
      stream,
      ...(request.responseFormat ? { text: { format: request.responseFormat } } : {}),
      ...(tools ? { tools } : {}),
      ...(request.toolChoice ? { tool_choice: request.toolChoice } : {}),
    }
  }

  const post = async (
    body: CodexRequestBody,
    requestHeaders?: Record<string, string>,
    signal?: AbortSignal,
    invocation?: ProviderInvocationRequest,
  ): Promise<Response> => {
    const init: RequestInit = {
      body: invocation ? serializeProviderWire(invocation, body, 'responses') : JSON.stringify(body),
      headers: { ...requestHeaders, ...headers },
      method: 'POST',
      ...(signal ? { signal } : {}),
    }
    // Ledger is the operator's own chokepoint, reached like every other Ledger
    // route; a personal subscription's vendor host goes through the pinned
    // dispatcher.
    const response = ledgerRouted
      ? await inferenceTransport.fetch(`${baseUrl}/responses`, init)
      : await safeFetch(`${baseUrl}/responses`, init,
        { credentialsPresent: true, dispatcherTimeouts: inferenceDispatcherTimeouts(), maxRedirects: 0 })
    if (!response.ok) {
      throw await providerHttpError({
        ledgerRouted,
        operation: 'chat',
        provider: PROVIDER,
        response,
      })
    }
    return response
  }

  const unsupportedEmbedding = (): never => {
    throw new Error(`${profile.displayName} Responses inference does not serve embeddings`)
  }

  return {
    provider: PROVIDER,

    async checkHealth(): Promise<ProviderHealthReport> {
      // The backend exposes no unauthenticated probe, and spending a real
      // generation to answer "is it up" would bill the person for a health
      // check. Liveness is proven by the next actual run.
      return { checkedAt: nowIso(), status: 'unknown' }
    },

    close(): void {
      // Stateless HTTP connector.
    },

    async embed(_request: ProviderEmbeddingRequest): Promise<ProviderEmbeddingResult> {
      return unsupportedEmbedding()
    },

    async embedBatch(
      _request: ProviderEmbeddingBatchRequest,
    ): Promise<ProviderEmbeddingBatchResult> {
      return unsupportedEmbedding()
    },

    async getModelCapabilities(model: string): Promise<ModelCapabilitySnapshot> {
      return createBaseSnapshot({
        model,
        provider: PROVIDER,
        structuredOutputMode: 'native-json',
        supportsEmbeddings: false,
        supportsVision: true,
        systemPromptMode: 'native',
        toolCallingMode: 'native',
        toolResultMode: 'native-tool-message',
      })
    },

    async getProviderMeta() {
      return {
        displayName: personal ? `${profile.displayName} (personal subscription)` : profile.displayName,
        provider: PROVIDER,
        supportsModelDiscovery: false,
      }
    },

    async listModels() {
      return []
    },

    async invoke(request: ProviderInvocationRequest): Promise<ProviderInvocationResult> {
      const startedAt = Date.now()
      const model = resolveModel(request.model)
      try {
        const response = await post(
          buildBody(request, model, false),
          request.requestHeaders,
          request.signal,
          request,
        )
        const result = readCodexResponse(
          (await response.json()) as Record<string, unknown>,
        )
        return {
          finishReason: result.finishReason,
          invocation: createInvocationRecord({
            correlationId: request.correlationId,
            finishReason: result.finishReason,
            latencyMs: Date.now() - startedAt,
            metadata: request.metadata,
            model,
            operationType: 'chat',
            provider: PROVIDER,
            requestId: request.requestId,
            usage: result.usage,
          }),
          outputText: result.outputText,
          toolCalls: result.toolCalls,
        }
      } catch (error) {
        throw providerError({
          cause: error,
          correlationId: request.correlationId,
          latencyMs: Date.now() - startedAt,
          metadata: request.metadata,
          model,
          operationType: 'chat',
          provider: PROVIDER,
          requestId: request.requestId,
        })
      }
    },

    /**
     * Raw passthrough for callers that build their own body (the Agent
     * Designer). Same endpoint, same credential — never a second code path for
     * constructing the request.
     */
    async fetchCompletion(
      body: Record<string, unknown>,
      requestHeaders?: Record<string, string>,
    ): Promise<Response> {
      return post(body as unknown as CodexRequestBody, requestHeaders)
    },

    async *stream(
      request: ProviderInvocationRequest,
    ): AsyncGenerator<ProviderStreamEvent, ProviderInvocationResult, undefined> {
      const startedAt = Date.now()
      const model = resolveModel(request.model)
      try {
        const response = await post(
          buildBody(request, model, true),
          request.requestHeaders,
          request.signal,
          request,
        )
        const stream = collectCodexStream(response)
        let next = await stream.next()
        while (!next.done) {
          yield next.value
          next = await stream.next()
        }
        return {
          finishReason: next.value.finishReason,
          invocation: createInvocationRecord({
            correlationId: request.correlationId,
            finishReason: next.value.finishReason,
            latencyMs: Date.now() - startedAt,
            metadata: request.metadata,
            model,
            operationType: 'chat',
            provider: PROVIDER,
            requestId: request.requestId,
            usage: next.value.usage,
          }),
          outputText: next.value.outputText,
          toolCalls: next.value.toolCalls,
        }
      } catch (error) {
        throw providerError({
          cause: error,
          correlationId: request.correlationId,
          latencyMs: Date.now() - startedAt,
          metadata: request.metadata,
          model,
          operationType: 'chat',
          provider: PROVIDER,
          requestId: request.requestId,
        })
      }
    },
  }
}
