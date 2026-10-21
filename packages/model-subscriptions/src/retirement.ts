import { ModelSubscriptionError, SUBSCRIPTION_ERROR_CODES } from './types.js'

/** Legacy provider identifiers stay readable; they never grant server authority. */
export const SERVER_CODEX_RETIRED_REASON =
  'Connect ChatGPT on your computer and choose its model in this agent’s settings.'

export const assertServerSubscriptionProvider = (provider: string): void => {
  if (provider === 'openai_codex' || provider === 'openai-codex' || provider === 'codex-subscription') {
    throw new ModelSubscriptionError(SUBSCRIPTION_ERROR_CODES.PROVIDER_RETIRED, SERVER_CODEX_RETIRED_REASON)
  }
}

export const subscriptionProviderDisplayName = (provider: string): string | null =>
  provider === 'openai_codex' || provider === 'openai-codex' ? 'ChatGPT (computer connection required)' : null
