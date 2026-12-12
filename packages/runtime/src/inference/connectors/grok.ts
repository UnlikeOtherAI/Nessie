import type { ModelProviderConfig, ProviderConnector } from '../types.js'
import { createResponsesConnector } from './responses-connector.js'

export const createGrokConnector = (config: ModelProviderConfig): ProviderConnector =>
  createResponsesConnector(config, {
    baseUrl: 'https://api.x.ai/v1',
    defaultModel: 'grok-4',
    displayName: 'Grok',
    nonStrictTools: false,
    provider: 'grok-subscription',
    reasoningSummary: false,
  })
