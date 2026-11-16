import type { QueryClient } from '@tanstack/react-query'
import { agentKeys } from '../agents/keys'
import { channelKeys } from '../channels/keys'
import { threadKeys } from './keys'

// A read changes both the room's total and the conversation/reply doorways.
// Share this between the acknowledgement and the reader's other devices.
// A live-event caller passes its coalesced unread refresh, so a burst of reads costs one request.
export const invalidateThreadReadProjections = (
  queryClient: QueryClient, threadId: string, rootMessageId?: string,
  refreshUnread: () => void = () => {
    void queryClient.invalidateQueries({ queryKey: threadKeys.unreadDirectMessages })
  },
): void => {
  void queryClient.invalidateQueries({ queryKey: channelKeys.all })
  refreshUnread()
  void queryClient.invalidateQueries({ queryKey: threadKeys.conversation(threadId) })
  void queryClient.invalidateQueries({ queryKey: threadKeys.messages(threadId) })
  if (rootMessageId) {
    void queryClient.invalidateQueries({ queryKey: threadKeys.message(threadId, rootMessageId) })
  }
  void queryClient.invalidateQueries({ predicate: (query) =>
    query.queryKey[0] === agentKeys.all[0]
    && query.queryKey[2] === agentKeys.conversations()[2]
    && query.queryKey[3] !== agentKeys.suggestions('', '')[3],
  })
}

/**
 * The same refresh after an acknowledgement that covered several threads (a
 * room, or everything in Threads): the shared totals once, each thread's own
 * conversation and feed, and the Threads inbox, whose cards it may have read.
 */
export const invalidateWideReadProjections = (queryClient: QueryClient, threadIds: readonly string[]): void => {
  void queryClient.invalidateQueries({ queryKey: channelKeys.all })
  void queryClient.invalidateQueries({ queryKey: threadKeys.unreadDirectMessages })
  void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
  for (const threadId of threadIds) {
    void queryClient.invalidateQueries({ queryKey: threadKeys.conversation(threadId) })
    void queryClient.invalidateQueries({ queryKey: threadKeys.messages(threadId) })
  }
  void queryClient.invalidateQueries({ predicate: (query) =>
    query.queryKey[0] === agentKeys.all[0]
    && query.queryKey[2] === agentKeys.conversations()[2]
    && query.queryKey[3] !== agentKeys.suggestions('', '')[3],
  })
}
