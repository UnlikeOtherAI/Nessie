import type { ModelProviderConfig, ProviderConnector } from '../types.js'
/** Legacy selections remain parseable, but never resolve a server credential. */
export const rejectServerCodex = (): never => {
  throw Object.assign(new Error('Connect ChatGPT on your computer and choose its model in this agent’s settings.'),
    { code: 'MODEL_SUBSCRIPTION_PROVIDER_RETIRED' })
}

export const createCodexConnector = (_config: ModelProviderConfig): ProviderConnector => rejectServerCodex()
