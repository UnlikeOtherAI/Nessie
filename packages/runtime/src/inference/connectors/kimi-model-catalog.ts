import type { SubscriptionModelOption } from '@nessie/schemas'
import { fetchProviderModelList } from './provider-model-list.js'

/** Only account-authenticated provider metadata defines the available models. */
export const fetchKimiModelList = async (baseUrl: string, headers: Record<string, string>) =>
  fetchProviderModelList({
    url: `${baseUrl.replace(/\/+$/, '')}/v1/models`, headers, provider: 'kimi',
  })

/** Missing account-specific capacity is conservative, never guessed as 1M. */
export const kimiModelCapacity = (row: SubscriptionModelOption) => ({
  maxInputTokens: row.contextWindowTokens ?? 262_144,
  maxOutputTokens: row.maxOutputTokens ?? row.contextWindowTokens ?? 262_144,
})
