import type {
  CapabilityCatalog,
  CapabilityResolution,
  ConnectorRegistry,
  ModelProviderConfig,
} from './types.js'
import { rejectServerCodex } from './connectors/codex.js'

const DEFAULT_MODELS: Partial<Record<ModelProviderConfig['provider'], string>> = {
  kimi: 'kimi-for-coding',
  deepseek: 'deepseek-v4-flash',
  openai: 'gpt-5-mini',
  'grok-subscription': 'grok-4',
  'openai-compatible': 'gpt-5-mini',
}

const capabilityCacheKey = (
  config: ModelProviderConfig,
  model: string,
): string => `${config.provider}:${config.baseUrl ?? ''}:${model}`

export const createCapabilityCatalog = (
  registry: ConnectorRegistry,
): CapabilityCatalog => {
  const cache = new Map<string, CapabilityResolution>()

  return {
    invalidate(provider, model) {
      if (model) {
        for (const key of cache.keys()) {
          if (key.startsWith(`${provider}:`) && key.endsWith(`:${model}`)) {
            cache.delete(key)
          }
        }
        return
      }

      for (const key of cache.keys()) {
        if (key.startsWith(`${provider}:`)) {
          cache.delete(key)
        }
      }
    },

    async resolve(
      config: ModelProviderConfig,
      model = config.modelName,
    ): Promise<CapabilityResolution> {
      if (config.provider === 'codex-subscription') rejectServerCodex()
      const resolvedModel = model ?? config.modelName ?? DEFAULT_MODELS[config.provider]
      if (!resolvedModel) throw new Error('Choose a model before checking its capabilities.')
      const key = capabilityCacheKey(config, resolvedModel)
      const cached = cache.get(key)
      if (cached) {
        return cached
      }

      const connector = registry.getConfigured(config)
      const effectiveSnapshot = await connector.getModelCapabilities(resolvedModel)
      const resolution: CapabilityResolution = {
        effectiveSnapshot,
        effectiveSource: 'static',
        overrideActive: false,
      }

      cache.set(key, resolution)
      return resolution
    },
  }
}
