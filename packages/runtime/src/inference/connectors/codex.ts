import type { ModelProviderConfig, ProviderConnector } from '../types.js'
import { createSubscriptionResponsesConnector } from './subscription-responses.js'
import { DEFAULT_CODEX_MODEL } from './codex-responses-protocol.js'

export const createCodexConnector = (config: ModelProviderConfig): ProviderConnector =>
  createSubscriptionResponsesConnector(config, {
    baseUrl: 'https://chatgpt.com/backend-api/codex',
    defaultModel: DEFAULT_CODEX_MODEL,
    displayName: 'ChatGPT Codex',
    provider: 'codex-subscription',
    reasoningSummary: true,
  })
