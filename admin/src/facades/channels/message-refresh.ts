import type { QueryClient } from '@tanstack/react-query'
import { refreshLiveQueries } from '../realtime/coalesced-refresh'
import { threadKeys } from '../threads/keys'
import { channelKeys } from './keys'

type MessageNotice = {
  channelId?: string
  threadId?: string
  messageId?: string
  role?: string
}

/** Message delivery changes the inbox, directory and the room it belongs to.
 * A system post can also be a private room access request or grant. If the
 * transport omits the room or role, retain the corresponding wider refresh.
 * Access changes, edits, deletions and gap recovery keep their own handlers.
 */
export const refreshMessageReads = (client: QueryClient, notice: MessageNotice, includeFeed: boolean) => {
  const { channelId, threadId, messageId, role } = notice
  const event = threadId && messageId ? JSON.stringify([threadId, messageId, channelId]) : undefined
  refreshLiveQueries(client, {
    queryKey: channelKeys.all,
    predicate: ({ queryKey: key }) => {
      if (key[1] === channelKeys.locked[1]) return !role || role === 'system'
      if (key[1] === channelKeys.detail()[1]) return !channelId || key[2] === channelId
      if (key[2] === channelKeys.webhooks()[2]) return false
      if (key[2] === channelKeys.files()[2] || key[2] === channelKeys.messageSearch(undefined, '')[2]) {
        return !channelId || key[1] === channelId
      }
      return true
    },
  }, event)
  if (includeFeed && threadId) refreshLiveQueries(client, { queryKey: threadKeys.messages(threadId) }, event)
}
