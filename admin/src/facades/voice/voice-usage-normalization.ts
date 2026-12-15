import type { VoiceUsageSnapshot } from '@nessie/schemas'

/** Google's usage metadata, mapped onto the shape Ledger stores. */
export const normaliseUsage = (metadata: Record<string, unknown>): VoiceUsageSnapshot => {
  const count = (key: string): number => {
    const value = metadata[key]
    return typeof value === 'number' && Number.isFinite(value) ? value : 0
  }
  const modalities = (key: string): Record<string, number> => {
    const raw = metadata[key]
    if (!Array.isArray(raw)) return {}
    const totals: Record<string, number> = {}
    for (const entry of raw) {
      const item = entry as { modality?: unknown; tokenCount?: unknown }
      if (typeof item?.modality !== 'string') continue
      const tokens = typeof item.tokenCount === 'number' ? item.tokenCount : 0
      totals[item.modality] = (totals[item.modality] ?? 0) + tokens
    }
    return totals
  }

  return {
    promptTokens: count('promptTokenCount'),
    cachedPromptTokens: count('cachedContentTokenCount'),
    responseTokens: count('responseTokenCount'),
    toolUsePromptTokens: count('toolUsePromptTokenCount'),
    thoughtTokens: count('thoughtsTokenCount'),
    totalTokens: count('totalTokenCount'),
    inputModalities: modalities('promptTokensDetails'),
    cachedModalities: modalities('cacheTokensDetails'),
    outputModalities: modalities('responseTokensDetails'),
    toolUsePromptModalities: modalities('toolUsePromptTokensDetails'),
  }
}
