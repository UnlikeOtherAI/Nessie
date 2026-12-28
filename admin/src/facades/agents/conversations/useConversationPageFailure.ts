import { hashKey, type QueryKey } from '@tanstack/react-query'
import { useState } from 'react'
import { conversationPageFailure, type ConversationPageFailure } from './conversation-list-state'

/** Keep the retry tied to the current query and its last successful page.
 * Placeholder rows from a different search never inherit its failed read. */
export const useConversationPageFailure = (
  key: QueryKey,
  query: {
    error: unknown
    hasNextPage: boolean
    isFetchNextPageError: boolean
    isPlaceholderData: boolean
    isSuccess: boolean
  },
  nextCursor: string | null | undefined,
) => {
  const [held, remember] = useState<ConversationPageFailure | null>(null)
  const next = query.isPlaceholderData ? null : conversationPageFailure(
    held, hashKey(key), query.hasNextPage ? nextCursor ?? null : null, query,
  )
  if (next !== held) remember(next)
  return next
}
