import { useQuery } from '@tanstack/react-query'

import type { UnreadDirectMessageRecord } from '../../lib/api-client'
import { threadKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

export type UnreadMessageRecord = UnreadDirectMessageRecord & { href: string; threadId?: string }

export const useUnreadMessages = (channelId?: string) => {
  const apiClient = useApiClient()

  return useQuery<UnreadMessageRecord[]>({
    queryKey: channelId ? threadKeys.unreadMessagesInChannel(channelId) : threadKeys.unreadMessages,
    queryFn: async () => {
      const response = await apiClient.get<{ items: UnreadMessageRecord[] }>(
        channelId ? `/api/v1/messaging/channels/unread?channelId=${encodeURIComponent(channelId)}` : '/api/v1/messaging/channels/unread',
      )
      return response.items
    },
    // SSE refreshes the active query immediately; this interval reconciles a
    // changed membership or a missed frame without a second persistent socket.
    refetchInterval: 15_000,
  })
}
