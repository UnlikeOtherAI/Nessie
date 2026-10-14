import type { PresentedAgentCardBlock } from '@nessie/schemas'
import type { AgentCardFieldValue } from './AgentCardBlocks'

/** Canonical mail resolves recipients as arrays, while open forms use text. */
export const visibleAgentCardMailFields = (
  blocks: PresentedAgentCardBlock[],
  serviceKey: string | undefined,
  values: Record<string, AgentCardFieldValue>,
): PresentedAgentCardBlock[] => blocks.filter((block) => {
  if (serviceKey !== 'mail' || block.type !== 'input'
    || !['cc', 'bcc'].includes(block.key) || block.required) return true
  const value = values[block.key]
  return Array.isArray(value) ? value.some(address => address.trim().length > 0)
    : typeof value === 'string' ? value.trim().length > 0 : value !== undefined
})
