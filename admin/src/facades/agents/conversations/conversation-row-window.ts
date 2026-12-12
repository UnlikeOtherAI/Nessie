import type { AgentConversationSummary } from '@nessie/schemas'

/** One ordering/window/grouping rule for the rich browser and lightweight menu. */
export const conversationRowWindow = <T extends AgentConversationSummary>(input: {
  activeThreadId: string | null
  rows: T[]
  limit: number | ((rows: T[]) => number) | null
  hasNextPage: boolean
}) => {
  const limit = typeof input.limit === 'function' ? input.limit(input.rows) : input.limit
  const conversations = limit === null ? input.rows : input.rows.slice(0, limit)
  const onScreen = (folded: T[]) => folded.some((row) => row.id === input.activeThreadId)
  const tickets = conversations.filter((row) => row.ticket)
  const documents = conversations.filter((row) => !row.ticket && row.document)
  return {
    conversations, documents, tickets,
    documentsOnScreen: onScreen(documents), ticketsOnScreen: onScreen(tickets),
    hasMore: limit !== null && (input.rows.length > limit || input.hasNextPage),
    limit, loaded: input.rows.length,
    others: conversations.filter((row) => !row.ticket && !row.document),
  }
}
