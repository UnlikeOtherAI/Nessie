import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ConversationReminderListSchema } from '@nessie/schemas'
import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { threadKeys } from './keys'

export const useConversationReminders = (threadId: string | null, enabled = true) => {
  const apiClient = useApiClient()
  return useQuery({
    queryKey: threadKeys.reminders(threadId ?? undefined),
    queryFn: async () => ConversationReminderListSchema.parse(
      await apiClient.get(`/api/threads/${threadId}/reminders`),
    ),
    enabled: enabled && Boolean(threadId),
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
