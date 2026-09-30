import type { ModelProviderConfig, ProviderConnector } from '../types.js'
import { createSubscriptionResponsesConnector } from './subscription-responses.js'

export const createGrokConnector = (config: ModelProviderConfig): ProviderConnector =>
  createSubscriptionResponsesConnector(config, {
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-4',
    displayName: 'Grok',
    provider: 'grok-subscription',
    reasoningSummary: false,
  })
