import type { SubscriptionModelOption } from '@nessie/schemas'
import { fetchProviderModelList } from './provider-model-list.js'

/** Coding IDs, never Moonshot pay-as-you-go IDs. Aliases may move upstream. */
export const KIMI_CODING_MODELS: readonly SubscriptionModelOption[] = [
  { model: 'k3', displayName: 'Kimi K3',
    description: 'Up to 1M context on eligible plans; account access must be checked.', availability: 'unverified' },
  { model: 'k3-256k', displayName: 'Kimi K3 256K', contextWindowTokens: 262_144, availability: 'unverified' },
  { model: 'kimi-for-coding', displayName: 'Kimi for Coding',
    description: 'Provider-managed coding alias (currently K2.8 Preview).', availability: 'unverified' },
  { model: 'kimi-for-coding-highspeed', displayName: 'Kimi K2.7 Code HighSpeed',
    contextWindowTokens: 262_144, description: 'Requires an eligible HighSpeed plan.', availability: 'unverified' },
]

/** An incomplete listing is evidence, not proof that omitted coding IDs fail. */
export const completeKimiModelList = (listed: SubscriptionModelOption[]): SubscriptionModelOption[] => {
  if (listed.length === 0) return []
  const byId = new Map(listed.map((row) => [row.model, row]))
  return [
    ...KIMI_CODING_MODELS.map((known) => {
      const live = byId.get(known.model)
      if (!live) return { ...known }
      return { ...known, ...live, displayName: known.displayName, description: known.description ?? live.description }
    }),
    ...listed.filter((row) => !KIMI_CODING_MODELS.some((known) => known.model === row.model)),
  ]
}

export const fetchKimiModelList = async (baseUrl: string, headers: Record<string, string>) =>
  completeKimiModelList(await fetchProviderModelList({
    url: `${baseUrl.replace(/\/+$/, '')}/v1/models`, headers, provider: 'kimi',
  }))

/** Missing account-specific capacity is conservative, never guessed as 1M. */
export const kimiModelCapacity = (row: SubscriptionModelOption) => ({
  maxInputTokens: row.contextWindowTokens ?? 262_144,
  maxOutputTokens: row.maxOutputTokens ?? row.contextWindowTokens ?? 262_144,
})
