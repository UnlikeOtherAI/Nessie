import { UnreadDirectMessageSummarySchema, type UnreadDirectMessageSummary } from '@nessie/schemas'
import { useQuery } from '@tanstack/react-query'

import type {
  UnreadDirectMessageRecord,
  UnreadDirectMessagesResponse,
} from '../../lib/api-client'
import { threadKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useLayerRead } from '../../providers/LayerReadActivityProvider'

export const useUnreadDirectMessageSummary = () => {
  const apiClient = useApiClient()
  return useQuery<UnreadDirectMessageSummary>({
    queryKey: threadKeys.unreadDirectMessageSummary,
    queryFn: () => apiClient.get('/api/direct-messages/unread/summary', UnreadDirectMessageSummarySchema),
    refetchInterval: 15_000,
  })
}

export const useUnreadDirectMessages = () => {
  const apiClient = useApiClient()
  const enabled = useLayerRead(threadKeys.unreadDirectMessages)
  return useQuery<UnreadDirectMessageRecord[]>({
    enabled,
    queryKey: threadKeys.unreadDirectMessages,
    queryFn: async () => {
      const response = await apiClient.get<UnreadDirectMessagesResponse>(
        '/api/direct-messages/unread',
      )
      return response.items
    },
    // SSE refreshes the active query immediately; this interval reconciles a
    // changed membership or a missed frame without a second persistent socket.
    refetchInterval: 15_000,
  })
}
