import type { QueryClient } from '@tanstack/react-query'
import { agentKeys } from '../agents/keys'
import { channelKeys } from '../channels/keys'
import { threadKeys } from './keys'

// A read changes both the room's total and the conversation/reply doorways.
// Share this between the acknowledgement and the reader's other devices.
// A live-event caller passes its coalesced unread refresh, so a burst of reads costs one request.
export const invalidateThreadReadProjections = (
  queryClient: QueryClient, threadId?: string, rootMessageId?: string,
  refreshUnread: () => void = () => {
    void queryClient.invalidateQueries({ queryKey: threadKeys.unreadMessages })
  },
): void => {
  void queryClient.invalidateQueries({ queryKey: channelKeys.all })
  refreshUnread()
  if (threadId) {
    void queryClient.invalidateQueries({ queryKey: threadKeys.conversation(threadId) })
    void queryClient.invalidateQueries({ queryKey: threadKeys.messages(threadId) })
    if (rootMessageId) {
      void queryClient.invalidateQueries({ queryKey: threadKeys.message(threadId, rootMessageId) })
    }
  } else {
    void queryClient.invalidateQueries({ predicate: ({ queryKey }) =>
      queryKey[0] === threadKeys.conversation()[0]
      && ['conversation', 'message', 'messages', 'replies'].includes(String(queryKey[2])),
    })
  }
  void queryClient.invalidateQueries({ predicate: (query) =>
    query.queryKey[0] === agentKeys.all[0]
    && query.queryKey[2] === agentKeys.conversations()[2]
    && query.queryKey[3] !== agentKeys.suggestions('', '')[3],
  })
}
