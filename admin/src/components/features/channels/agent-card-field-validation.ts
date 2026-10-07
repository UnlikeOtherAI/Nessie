import type { PresentedAgentCardBlock } from '@nessie/schemas'
import { ApiClientError } from '@nessie/client-core'

/** Presence only; the server still validates types, choices and authority. */
export const missingAgentCardFields = (
  blocks: PresentedAgentCardBlock[],
  values: Record<string, unknown>,
  secrets: Record<string, string>,
  submits: boolean,
  collectsValues: boolean,
): string[] => blocks.flatMap((block) => {
  if (submits && block.type === 'input' && block.required) {
    const value = values[block.key]
    return value === undefined || value === null || value === '' ? [block.key] : []
  }
  if ((submits || collectsValues) && !collectsValues && block.type === 'secret') {
    return !secrets[block.key]?.trim() ? [block.key] : []
  }
  return []
})

/** Only the card's declared editable fields may receive a server field refusal. */
export const refusedAgentCardFields = (error: unknown, blocks: PresentedAgentCardBlock[]): string[] => {
  if (!(error instanceof ApiClientError) || error.code !== 'CARD_INVALID_VALUES') return []
  const details = error.details as { fieldKeys?: unknown } | undefined
  if (!Array.isArray(details?.fieldKeys)) return []
  const editable = new Set(blocks.flatMap((block) =>
    block.type === 'input' || block.type === 'secret' ? [block.key] : []))
  return details.fieldKeys.filter((key): key is string => typeof key === 'string' && editable.has(key))
}
