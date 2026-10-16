import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { ConversationReminderListSchema } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { threadKeys } from './keys'
import { useLayerRead } from '../../providers/LayerReadActivityProvider'

export const useConversationReminders = (threadId: string | null, enabled = true) => {
  const apiClient = useApiClient()
  const key = threadKeys.reminders(threadId ?? undefined)
  const active = useLayerRead(key, enabled && Boolean(threadId))
  return useInfiniteQuery({
    queryKey: key,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => ConversationReminderListSchema.parse(
      await apiClient.get(`/api/threads/${threadId}/reminders${pageParam ? `?cursor=${pageParam}` : ''}`),
    ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: active,
    refetchInterval: 30_000,
  })
}

export const useCancelConversationReminder = (threadId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (reminderId: string) => apiClient.delete(
      `/api/threads/${threadId}/reminders/${reminderId}`,
    ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: threadKeys.reminders(threadId) }),
  })
}
