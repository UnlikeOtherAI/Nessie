import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { ConversationReminderListSchema } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { threadKeys } from './keys'

export { shouldPollConversationReminders } from './reminder-scope'

export const useConversationReminders = (threadId: string | null, enabled = true) => {
  const apiClient = useApiClient()
  return useInfiniteQuery({
    queryKey: threadKeys.reminders(threadId ?? undefined),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => ConversationReminderListSchema.parse(
      await apiClient.get(`/api/v1/messaging/threads/${threadId}/reminders${pageParam ? `?cursor=${pageParam}` : ''}`),
    ),
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: enabled && Boolean(threadId),
    refetchInterval: 30_000,
  })
}

export const useCancelConversationReminder = (threadId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (reminderId: string) => apiClient.delete(
      `/api/v1/messaging/threads/${threadId}/reminders/${reminderId}`,
    ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: threadKeys.reminders(threadId) }),
  })
}
