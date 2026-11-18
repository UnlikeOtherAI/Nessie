import { useQuery } from '@tanstack/react-query'

import type { UnreadDirectMessageRecord } from '../../lib/api-client'
import { threadKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

type UnreadMessageRecord = UnreadDirectMessageRecord & { href: string }

export const useUnreadMessages = () => {
  const apiClient = useApiClient()

  return useQuery<UnreadMessageRecord[]>({
    queryKey: threadKeys.unreadMessages,
    queryFn: async () => {
      const response = await apiClient.get<{ items: UnreadMessageRecord[] }>(
        '/api/channels/unread',
      )
      return response.items
    },
    // SSE refreshes the active query immediately; this interval reconciles a
    // changed membership or a missed frame without a second persistent socket.
    refetchInterval: 15_000,
  })
}
