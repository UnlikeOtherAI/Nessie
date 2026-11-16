import { useShellQuerySubscription, useShellReadPolicy } from '../realtime/shell-read-policy'
import { useQuery } from '@tanstack/react-query'

import type {
  UnreadDirectMessageRecord,
  UnreadDirectMessagesResponse,
} from '../../lib/api-client'
import { threadKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

export const useUnreadDirectMessages = () => {
  const policy = useShellReadPolicy()
  const apiClient = useApiClient()

  return useQuery<UnreadDirectMessageRecord[]>({
    ...useShellQuerySubscription(threadKeys.unreadDirectMessages),
    queryKey: threadKeys.unreadDirectMessages,
    queryFn: async () => {
      const response = await apiClient.get<UnreadDirectMessagesResponse>(
        '/api/direct-messages/unread',
      )
      return response.items
    },
    // SSE refreshes the active query immediately; this interval reconciles a
    // changed membership or a missed frame without a second persistent socket.
    enabled: policy.attentionEnabled,
    refetchInterval: policy.attentionPolling ? 15_000 : false,
  })
}
