import type { QueryClient } from '@tanstack/react-query'
import { agentKeys } from '../agents/keys'
import { channelKeys } from '../channels/keys'
import { refreshLiveQueries } from '../realtime/coalesced-refresh'
import { threadKeys } from './keys'

// Re-read the page at its current cursor. Resetting it first would unmount
// every card, including editors and their unsaved changes on unrelated rows.
export const refreshThreadActivity = (queryClient: QueryClient): void =>
  refreshLiveQueries(queryClient, { queryKey: threadKeys.activityRoot })

// A read changes both the room's total and the conversation/reply doorways.
// Share this between the acknowledgement and the reader's other devices.
export const invalidateThreadReadProjections = (
  queryClient: QueryClient, threadId?: string, rootMessageId?: string,
): void => {
  // A read moves counts in the directory, room detail and inbox. It never
  // changes access requests, webhook settings, file listings or search results.
  refreshLiveQueries(queryClient, {
    queryKey: channelKeys.all,
    predicate: ({ queryKey }) => queryKey.length === channelKeys.all.length
      || queryKey[1] === channelKeys.detail()[1] || queryKey[1] === channelKeys.inboxUnread[1],
  })
  refreshLiveQueries(queryClient, { queryKey: threadKeys.unreadMessages })
  if (threadId) {
    refreshLiveQueries(queryClient, { queryKey: threadKeys.conversation(threadId) })
    refreshLiveQueries(queryClient, { queryKey: threadKeys.messages(threadId) })
    if (rootMessageId) {
      refreshLiveQueries(queryClient, { queryKey: threadKeys.message(threadId, rootMessageId) })
    }
  } else {
    refreshLiveQueries(queryClient, { predicate: ({ queryKey }) =>
      queryKey[0] === threadKeys.conversation()[0]
      && ['conversation', 'message', 'messages', 'replies'].includes(String(queryKey[2])),
    })
  }
  refreshLiveQueries(queryClient, { predicate: (query) =>
    query.queryKey[0] === agentKeys.all[0]
    && query.queryKey[2] === agentKeys.conversations()[2]
    && query.queryKey[3] !== agentKeys.suggestions('', '')[3],
  })
}
