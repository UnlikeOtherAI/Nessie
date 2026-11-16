import { useQueryClient } from '@tanstack/react-query'

import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { invalidateWideReadProjections } from './read-invalidation'
import { readUntilComplete, type WideReadResult } from './wide-read'

/**
 * "Mark as read" for one or more rooms — a project's row marks each of its
 * channels. Everything in a room the person may read: its main chat, its
 * reply threads and every conversation inside it (`POST /api/channels/:id/read`).
 */
export const useMarkRoomsRead = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (channelIds: readonly string[]) => {
      const threadIds: string[] = []
      for (const channelId of channelIds) {
        threadIds.push(...await readUntilComplete(() =>
          apiClient.post<WideReadResult>(`/api/channels/${encodeURIComponent(channelId)}/read`, {})))
      }
      return threadIds
    },
    onSettled: (threadIds) => invalidateWideReadProjections(queryClient, threadIds ?? []),
  })
}

/** "Mark all read" in Threads: every reply thread the inbox lists as unread. */
export const useMarkThreadsInboxRead = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => readUntilComplete(() => apiClient.post<WideReadResult>('/api/threads/activity/read', {})),
    onSettled: (threadIds) => invalidateWideReadProjections(queryClient, threadIds ?? []),
  })
}
