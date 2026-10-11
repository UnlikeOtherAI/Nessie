import type { InfiniteData } from '@tanstack/react-query'
import type { CommsConversationListResponse } from '@nessie/schemas'

/**
 * One conversation's unread count, written into a cached Inbox list: opening
 * the conversation read it, so its row says so at once rather than at the
 * list's next poll. A list without the row, or with the same count, is
 * returned as it was, so nothing redraws for it.
 */
export const withConversationUnread = (
  data: InfiniteData<CommsConversationListResponse> | undefined,
  conversationId: string,
  unreadCount: number,
): InfiniteData<CommsConversationListResponse> | undefined => {
  if (!data?.pages.some((page) => page.conversations.some((row) =>
    row.id === conversationId && row.unreadCount !== unreadCount))) return data
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      conversations: page.conversations.map((row) =>
        row.id === conversationId ? { ...row, unreadCount } : row),
    })),
  }
}
