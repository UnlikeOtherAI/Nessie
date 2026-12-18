import type { AgentConversationSummary } from '@nessie/schemas'

/**
 * One ordering and window rule for the rich browser and the lightweight menu.
 * Workspace threads (ticket work, document reviews, event subjects) are not
 * here: the server leaves them out of a conversation list unless it is asked
 * for them by kind (`work`), so nothing in a window is folded.
 */
export const conversationRowWindow = <T extends AgentConversationSummary>(input: {
  rows: T[]
  limit: number | ((rows: T[]) => number) | null
  hasNextPage: boolean
}) => {
  const limit = typeof input.limit === 'function' ? input.limit(input.rows) : input.limit
  const conversations = limit === null ? input.rows : input.rows.slice(0, limit)
  return {
    conversations,
    hasMore: limit !== null && (input.rows.length > limit || input.hasNextPage),
    limit,
    loaded: input.rows.length,
  }
}
