import { isLedgerEndpoint } from '../../ledger-identity.js'
import type { ModelProviderConfig, ProviderConnector } from '../types.js'
import { createOpenAiLikeConnector } from './openai.js'
import { DEFAULT_OPENAI_MODEL } from './openai-chat-protocol.js'
import { createResponsesConnector } from './responses-connector.js'

/**
 * The Ledger endpoint a service's agent turns are sent to. OpenAI's current
 * models refuse function tools on chat/completions ("use /v1/responses"), so
 * Ledger's `openai` service speaks Responses; every other service speaks chat.
 * The agent model picker lists a model only when Ledger grants this endpoint.
 */
export const ledgerAgentEndpoint = (serviceId: string): 'chat/completions' | 'responses' =>
  serviceId === 'openai' ? 'responses' : 'chat/completions'

export const usesLedgerResponses = (config: ModelProviderConfig): boolean =>
  isLedgerEndpoint(config.baseUrl)
  && ledgerAgentEndpoint(config.serviceId ?? config.provider) === 'responses'

/**
 * OpenAI through Ledger: model turns go to `/v1/openai/responses`, which
 * Ledger streams and meters. Embeddings, health and the raw `fetchCompletion`
 * passthrough keep the chat connector, because their callers build OpenAI chat
 * bodies.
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
  return {
    ...chat,
    getModelCapabilities: responses.getModelCapabilities,
    invoke: responses.invoke,
    stream: responses.stream,
  }
}
