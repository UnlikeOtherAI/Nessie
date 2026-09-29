import { randomUUID } from 'node:crypto'
import { createCapabilityCatalog } from './catalog.js'
import { createConnectorRegistry } from './connectors.js'
import { resolveLedgerServiceBaseUrl } from '../ledger-identity.js'
import type {
  CapabilityCatalog,
  ConnectorRegistry,
  InferenceRequest,
  InferenceResult,
  InferenceService,
  InferenceStreamEvent,
  ModelProviderConfig,
  ProviderEmbeddingBatchResult,
  ProviderEmbeddingResult,
  ProviderInvocationRequest,
} from './types.js'

type InferenceServiceOptions = {
  capabilityCatalog?: CapabilityCatalog
  registry?: ConnectorRegistry
  requestIdFactory?: () => string
}

const buildRequestId = (
  request: Pick<InferenceRequest, 'actorContext' | 'requestId'>,
  requestIdFactory: () => string,
): string => request.requestId
  ?? request.actorContext?.actionContext.requestId
  ?? requestIdFactory()

const buildCorrelationId = (
  request: Pick<InferenceRequest, 'actorContext' | 'correlationId'>,
): string | undefined => request.correlationId
  ?? request.actorContext?.actionContext.correlationId

const buildProviderRequest = (
  request: InferenceRequest,
  requestId: string,
  model: string,
): ProviderInvocationRequest => ({
  correlationId: buildCorrelationId(request),
  maxOutputTokens: request.maxOutputTokens,
  messages: request.messages,
  metadata: request.metadata,
  requestHeaders: request.requestHeaders,
  model,
  promptCacheKey: request.promptCacheKey,
  ...(request.cacheBreakpoints ? { cacheBreakpoints: request.cacheBreakpoints } : {}),
  reasoningEffort: request.reasoningEffort,
  requestId,
  responseFormat: request.responseFormat,
  signal: request.signal,
  temperature: request.temperature,
  toolChoice: request.toolChoice,
  tools: request.tools,
})

const buildInferenceResult = (
  provider: ModelProviderConfig['provider'],
  model: string,
  result: {
    correlationId?: string
    finishReason?: InferenceResult['finishReason']
    invocations: InferenceResult['invocations']
    outputText: string
    reasoningText?: string
    requestId: string
    toolCalls: InferenceResult['toolCalls']
  },
): InferenceResult => ({
  correlationId: result.correlationId,
  finishReason: result.finishReason,
  invocations: result.invocations,
  model,
  outputText: result.outputText,
  provider,
  ...(result.reasoningText ? { reasoningText: result.reasoningText } : {}),
  requestId: result.requestId,
  toolCalls: result.toolCalls,
})

export const createInferenceService = (
  config: ModelProviderConfig,
  options: InferenceServiceOptions = {},
): InferenceService => {
  const resolvedConfig: ModelProviderConfig = {
    ...config,
    baseUrl: resolveLedgerServiceBaseUrl(
      config.baseUrl,
      config.serviceId ?? config.provider,
    ),
  }
  const registry = options.registry ?? createConnectorRegistry()
  const capabilityCatalog = options.capabilityCatalog ?? createCapabilityCatalog(registry)
  const requestIdFactory = options.requestIdFactory ?? randomUUID
  const connector = registry.getConfigured(resolvedConfig)

  const run: InferenceService['run'] = async (
    request: InferenceRequest,
  ): Promise<InferenceResult> => {
    const requestId = buildRequestId(request, requestIdFactory)
    const capabilities = await capabilityCatalog.resolve(resolvedConfig, request.model)
    const model = request.model ?? capabilities.effectiveSnapshot.model
    const providerRequest = buildProviderRequest(
      capabilities.effectiveSnapshot.toolCallingMode === 'disabled'
        ? { ...request, toolChoice: undefined, tools: undefined }
        : request,
      requestId,
      model,
    )
    const providerResult = await connector.invoke(providerRequest)
    const resolvedModel = providerResult.invocation.model

    return buildInferenceResult(resolvedConfig.provider, resolvedModel, {
      correlationId: providerResult.invocation.correlationId,
      finishReason: providerResult.finishReason,
      invocations: [providerResult.invocation],
      outputText: providerResult.outputText,
      reasoningText: providerResult.reasoningText,
      requestId,
      toolCalls: providerResult.toolCalls,
    })
  }

  const stream: NonNullable<InferenceService['stream']> = async function* (
    request: InferenceRequest,
  ): AsyncGenerator<InferenceStreamEvent, InferenceResult, undefined> {
    if (!connector.stream) {
      const result = await run(request)
      if (result.outputText) {
        yield { type: 'output_text.delta', text: result.outputText }
      }
      return result
    }

    const requestId = buildRequestId(request, requestIdFactory)
    const capabilities = await capabilityCatalog.resolve(resolvedConfig, request.model)
    const model = request.model ?? capabilities.effectiveSnapshot.model
    const providerRequest = buildProviderRequest(
      capabilities.effectiveSnapshot.toolCallingMode === 'disabled'
        ? { ...request, toolChoice: undefined, tools: undefined }
        : request,
      requestId,
      model,
    )
    const providerStream = connector.stream(providerRequest)

    let next = await providerStream.next()
    while (!next.done) {
      yield next.value
      next = await providerStream.next()
    }

    const resolvedModel = next.value.invocation.model

    return buildInferenceResult(resolvedConfig.provider, resolvedModel, {
      correlationId: next.value.invocation.correlationId,
      finishReason: next.value.finishReason,
      invocations: [next.value.invocation],
      outputText: next.value.outputText,
      reasoningText: next.value.invocation ? next.value.reasoningText : undefined,
      requestId,
      toolCalls: next.value.toolCalls,
    })
  }

  return {
    async checkHealth() {
      return connector.checkHealth()
    },

    close(): void {
      connector.close()
    },

    async embed(
      input: string,
      request = {},
    ): Promise<ProviderEmbeddingResult> {
      if (!connector.embed) {
        throw new Error(`${resolvedConfig.provider} does not support embeddings`)
      }

      return connector.embed({
        correlationId: request.correlationId
          ?? request.actorContext?.actionContext.correlationId,
        input,
        metadata: request.metadata,
        requestHeaders: request.requestHeaders,
        model: request.model,
        requestId:
          request.requestId
          ?? request.actorContext?.actionContext.requestId
          ?? requestIdFactory(),
      })
    },

    async embedBatch(
      input: string[],
      request = {},
    ): Promise<ProviderEmbeddingBatchResult> {
      if (!connector.embedBatch) {
        throw new Error(`${resolvedConfig.provider} does not support batch embeddings`)
      }

      return connector.embedBatch({
        correlationId: request.correlationId
          ?? request.actorContext?.actionContext.correlationId,
        input,
        metadata: request.metadata,
        requestHeaders: request.requestHeaders,
        model: request.model,
        requestId:
          request.requestId
          ?? request.actorContext?.actionContext.requestId
          ?? requestIdFactory(),
      })
    },

    async fetchCompletion(
      body: Record<string, unknown>,
      requestHeaders?: Record<string, string>,
    ): Promise<Response> {
      return connector.fetchCompletion(body, requestHeaders)
    },

    async getCapabilities(model = config.modelName) {
      return capabilityCatalog.resolve(resolvedConfig, model)
    },

    run,
    stream,
  }
}
