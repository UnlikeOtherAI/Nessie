import { isLedgerEndpoint } from '../../ledger-identity.js'
import type { ModelProviderConfig, ProviderConnector, ProviderInvocationRequest } from '../types.js'
import { createOpenAiLikeConnector } from './openai.js'
import { DEFAULT_OPENAI_MODEL } from './openai-chat-protocol.js'
import { createResponsesConnector } from './responses-connector.js'

/**
 * The Ledger endpoint a service's agent turns are sent to. OpenAI's current
 * models refuse function tools on chat/completions ("use /v1/responses"), so
 * Ledger's `openai` service speaks Responses; Ledger's `anthropic` service
 * offers only Anthropic's Messages API (`ledger-claude.ts`); every other
 * service speaks chat. The agent model picker lists a model only when Ledger
 * grants this endpoint.
 */
export const ledgerAgentEndpoint = (serviceId: string): 'chat/completions' | 'responses' | 'messages' =>
  serviceId === 'openai' ? 'responses' : serviceId === 'anthropic' ? 'messages' : 'chat/completions'

export const usesLedgerResponses = (config: ModelProviderConfig): boolean =>
  isLedgerEndpoint(config.baseUrl)
  && ledgerAgentEndpoint(config.serviceId ?? config.provider) === 'responses'

export const usesLedgerMessages = (config: ModelProviderConfig): boolean =>
  isLedgerEndpoint(config.baseUrl)
  && ledgerAgentEndpoint(config.serviceId ?? config.provider) === 'messages'

// The output limit OpenAI documents for every current GPT-6 model.
// https://developers.openai.com/api/docs/models
const GPT_MAX_OUTPUT_TOKENS = 128_000

/**
 * OpenAI through Ledger: model turns go to `/v1/openai/responses`, which
 * Ledger streams and meters. Embeddings, health and the raw `fetchCompletion`
 * passthrough keep the chat connector, because their callers build OpenAI chat
 * bodies.
 *
 * Every turn carries `max_output_tokens`: Ledger bounds a prepaid team's call
 * by it, and holds a call without one. The run's admitted output capacity is
 * used; with none, the model's documented limit.
 */
export const createLedgerOpenAiConnector = (config: ModelProviderConfig): ProviderConnector => {
  const chat = createOpenAiLikeConnector('openai', config)
  const responses = createResponsesConnector(config, {
    baseUrl: config.baseUrl ?? '',
    defaultModel: DEFAULT_OPENAI_MODEL,
    displayName: 'OpenAI',
    provider: 'openai',
    reasoningSummary: true,
  })
  const capped = (request: ProviderInvocationRequest): ProviderInvocationRequest =>
    request.maxOutputTokens === undefined ? { ...request, maxOutputTokens: GPT_MAX_OUTPUT_TOKENS } : request
  const stream = responses.stream
  if (!stream) throw new Error('The Responses connector does not stream')
  return {
    ...chat,
    getModelCapabilities: responses.getModelCapabilities,
    invoke: (request) => responses.invoke(capped(request)),
    stream: (request) => stream(capped(request)),
  }
}
