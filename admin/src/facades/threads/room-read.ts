import { useQueryClient } from '@tanstack/react-query'

import { useMutation } from '../../providers/useContentMutation'
import { useApiClient } from '../../providers/ApiClientProvider'
import { invalidateWideReadProjections } from './read-invalidation'
import { readUntilComplete, type WideReadResult } from './wide-read'

/**
 * The press, handed to its doorways as a function. A refusal is not handled
 * here beyond showing the truth: the mutation declares no `onError` of its
 * own, so the app-wide toast says the press failed, and the counts are read
 * again so the badges that stand are the server's.
 */
type WideReadPress<TVariables> = { isPending: boolean; markRead: (variables: TVariables) => void }

/**
 * "Mark as read" for one or more rooms — a project's row marks each of its
 * channels. Everything in a room the person may read: its main chat, its
 * reply threads and every conversation inside it (`POST /api/channels/:id/read`).
 */
export const useMarkRoomsRead = (): WideReadPress<readonly string[]> => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: async (channelIds: readonly string[]) => {
      const threadIds: string[] = []
      for (const channelId of channelIds) {
        threadIds.push(...await readUntilComplete(() =>
          apiClient.post<WideReadResult>(`/api/channels/${encodeURIComponent(channelId)}/read`, {})))
      }
      return threadIds
    },
    onSuccess: (threadIds) => invalidateWideReadProjections(queryClient, threadIds),
  })
  const { isPending, mutate } = mutation
  return {
    isPending,
    markRead: (channelIds) => mutate(channelIds, {
      onError: () => invalidateWideReadProjections(queryClient, []),
    }),
  }
}

/** "Mark all read" in Threads: every reply thread the inbox lists as unread. */
export const useMarkThreadsInboxRead = (): WideReadPress<void> => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const mutation = useMutation({
    mutationFn: () => readUntilComplete(() => apiClient.post<WideReadResult>('/api/threads/activity/read', {})),
    onSuccess: (threadIds) => invalidateWideReadProjections(queryClient, threadIds),
  })
  const { isPending, mutate } = mutation
  return {
    isPending,
    markRead: () => mutate(undefined, {
      onError: () => invalidateWideReadProjections(queryClient, []),
    }),
  }
}
