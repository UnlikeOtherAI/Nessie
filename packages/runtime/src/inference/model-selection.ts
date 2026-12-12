import type { ModelProviderName } from './types.js'

type DeploymentProvider = 'kimi' | 'deepseek' | 'openai'

const DEFAULT_MODEL_BY_PROVIDER: Record<DeploymentProvider, string> = {
  kimi: 'kimi-for-coding',
  deepseek: 'deepseek-v4-flash',
  openai: 'gpt-5-mini',
}

/** Provider selection is shared by execution and the read-only model presentation. */
export const resolveRuntimeProvider = (providerKey: string): Exclude<ModelProviderName, 'executor/chatgpt'> | null => {
  const normalized = providerKey.trim().toLowerCase()
  if (normalized === 'openai' || normalized === 'kimi' || normalized === 'deepseek'
    || normalized === 'openai-compatible' || normalized === 'codex-subscription'
    || normalized === 'grok-subscription') return normalized
  return null
}

export const resolveModelName = (provider: DeploymentProvider, requestedModel?: string | null): string =>
  requestedModel?.trim() || DEFAULT_MODEL_BY_PROVIDER[provider]

/** Resolve the actual shared route, including the deployment's Ledger service id. */
export const resolveDirectModelSelection = (
  input: { model: string | null; provider: string | null },
  config: { provider: string; modelName?: string; serviceId?: string },
): { model: string; provider: string } => {
  const provider = input.provider?.trim() || config.serviceId || config.provider
  const runtimeProvider = resolveRuntimeProvider(provider)
  const model = runtimeProvider === 'openai' || runtimeProvider === 'kimi' || runtimeProvider === 'deepseek'
    ? resolveModelName(runtimeProvider, input.model ?? config.modelName)
    : input.model?.trim() || config.modelName
  if (!model) throw new Error(`Direct route ${provider} is missing a model`)
  return { model, provider }
}
