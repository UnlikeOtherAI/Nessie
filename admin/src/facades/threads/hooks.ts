import { type InfiniteData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useMemo } from 'react'
import type { AgentConversationRecord, RenameThreadBody } from '@nessie/schemas'
import type { ThreadMessageRecord } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from '../agents/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { markThreadActivityReadInCache, type ThreadActivityResponse } from './activity-hooks'
import { threadKeys } from './keys'
import { fetchThreadMessage, flattenThreadMessagePages, threadMessagesInfiniteQueryOptions } from './queries'
import { invalidateThreadReadProjections } from './read-invalidation'

/** Guests can use the room's own message read, without requesting agent or board metadata. */
export const useGuestThreadRoom = (threadId?: string, channelId?: string) =>
  useApiQuery<boolean>({
    enabled: Boolean(threadId && channelId),
    queryKey: threadKeys.roomAccess(threadId, channelId),
    queryFn: async api => {
      if (!threadId || !channelId) return false
      const params = new URLSearchParams({ channelId, limit: '1' })
      await api.get(`/api/v1/messaging/threads/${encodeURIComponent(threadId)}/messages?${params}`)
      return true
    },
  })

export const useThreadMessages = (threadId?: string, options?: { refetchInterval?: number }) => {
  const apiClient = useApiClient()
  const query = useInfiniteQuery({
    ...threadMessagesInfiniteQueryOptions(apiClient, threadId ?? ''),
    enabled: Boolean(threadId),
    placeholderData: undefined,
    refetchInterval: options?.refetchInterval,
    refetchIntervalInBackground: false,
  })
  const messages = useMemo(() => flattenThreadMessagePages(query.data), [query.data])
  return { ...query, data: messages, pageCount: query.data?.pages.length ?? 0 }
}

export const useThreadReplies = (threadId?: string, rootMessageId?: string) => {
  const apiClient = useApiClient()
  const query = useInfiniteQuery({
    ...threadMessagesInfiniteQueryOptions(apiClient, threadId ?? '', rootMessageId),
    enabled: Boolean(threadId && rootMessageId),
    placeholderData: undefined,
  })
  const messages = useMemo(() => flattenThreadMessagePages(query.data), [query.data])
  return { ...query, data: messages, pageCount: query.data?.pages.length ?? 0 }
}

export type ThreadMessageDetail = { message: ThreadMessageRecord }

export const useThreadMessage = (threadId?: string, messageId?: string) =>
  useApiQuery<ThreadMessageDetail>({
    enabled: Boolean(threadId && messageId),
    placeholderData: undefined,
    queryFn: (apiClient) => fetchThreadMessage(apiClient, threadId ?? '', messageId ?? ''),
    queryKey: threadKeys.message(threadId, messageId),
  })

export const useLocateThreadMessage = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useCallback(
    (threadId: string, messageId: string) =>
      queryClient.fetchQuery({
        queryFn: () => fetchThreadMessage(apiClient, threadId, messageId),
        queryKey: threadKeys.message(threadId, messageId),
      }),
    [apiClient, queryClient],
  )
}

export const useRenameThread = () =>
  useApiMutation<AgentConversationRecord, { threadId: string } & RenameThreadBody>({
    mutationFn: (apiClient, { threadId, ...body }) =>
      apiClient.patch<AgentConversationRecord>(`/api/v1/agents/threads/${encodeURIComponent(threadId)}`, body),
    onSuccess: (conversation, _input, { queryClient }) => {
      queryClient.setQueryData(threadKeys.conversation(conversation.id), conversation)
      void queryClient.invalidateQueries({ queryKey: agentKeys.conversations(conversation.agentId) })
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
    },
  })

export const useMarkThreadRead = (threadId?: string) =>
  useApiMutation<
    unknown,
    { rootMessageId?: string; lastReadMessageId?: string; threadId: string; unread?: true; preserveUnreadMarks?: true }
  >({
    mutationFn: (apiClient, input) =>
      apiClient.post(`/api/v1/messaging/threads/${input.threadId}/read`, {
        ...(input.rootMessageId && { rootMessageId: input.rootMessageId, lastReadMessageId: input.lastReadMessageId }),
        ...(input.unread && { unread: true }),
        ...(input.preserveUnreadMarks && { preserveUnreadMarks: true }),
      }),
    onError: (_error, input, { queryClient }) => {
      invalidateThreadReadProjections(queryClient, input.threadId, input.rootMessageId)
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
    },
    onSuccess: (_result, input, { queryClient }) => {
      if (input.unread || input.preserveUnreadMarks) {
        invalidateThreadReadProjections(queryClient, input.threadId, input.rootMessageId)
        void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
        return
      }
      for (const unreadOnly of [false, true]) {
        queryClient.setQueryData<InfiniteData<ThreadActivityResponse>>(
          threadKeys.activity(unreadOnly),
          (cache) => markThreadActivityReadInCache(cache, { ...input, unreadOnly }),
        )
      }
      invalidateThreadReadProjections(queryClient, input.threadId, input.rootMessageId)
      void queryClient.invalidateQueries({
        predicate: (query) => query.queryKey.length > 3,
        queryKey: threadKeys.activityRoot,
      })
    },
    scope: threadId ? { id: `read-state:${threadId}` } : undefined,
  })

export { useThreadStream } from './thread-stream'
export { useConversation } from './conversation'
