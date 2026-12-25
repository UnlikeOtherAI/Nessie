import type { AgentListingItemSummary } from '@nessie/schemas'

export function instructionsOpened(items: readonly Pick<AgentListingItemSummary, 'id' | 'kind'>[],
  opened: ReadonlySet<string>) {
  const instructions = items.filter(item => item.kind === 'identity' || item.kind === 'working_rules')
  return instructions.length > 0 && instructions.every(item => opened.has(item.id))
}
