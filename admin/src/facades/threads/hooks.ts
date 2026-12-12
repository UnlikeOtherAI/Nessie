import {
  type InfiniteData, keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient,
} from '@tanstack/react-query'
import { useMemo } from 'react'
import type { AgentConversationRecord, RenameThreadBody } from '@nessie/schemas'
import type { ThreadMessageRecord } from '../../lib/api-client'
import { agentKeys } from '../agents/keys'
import { channelKeys } from '../channels/keys'
import { threadKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { flattenThreadMessagePages, threadMessagesInfiniteQueryOptions } from './queries'
import { markThreadActivityReadInCache, type ThreadActivityResponse } from './activity-hooks'
import type { RunThinkingLog } from './thinking'

export const useThreadMessages = (threadId?: string) => {
  const apiClient = useApiClient()

  const query = useInfiniteQuery({
    ...threadMessagesInfiniteQueryOptions(apiClient, threadId ?? ''),
    // Reuse this thread's cache; never paint another conversation's messages.
    placeholderData: undefined,
    enabled: Boolean(threadId),
  })
  const messages = useMemo(() => flattenThreadMessagePages(query.data), [query.data])
  return {
    ...query,
    data: messages,
    pageCount: query.data?.pages.length ?? 0,
  }
}

// Replies of one root message within a thread (#233 reply threads).
export const useThreadReplies = (threadId?: string, rootMessageId?: string) => {
  const apiClient = useApiClient()

  const query = useInfiniteQuery({
    ...threadMessagesInfiniteQueryOptions(
      apiClient,
      threadId ?? '',
      rootMessageId,
    ),
    // A reply panel must belong to its own root while the network catches up.
    placeholderData: undefined,
    enabled: Boolean(threadId) && Boolean(rootMessageId),
  })
  const messages = useMemo(() => flattenThreadMessagePages(query.data), [query.data])
  return {
    ...query,
    data: messages,
    pageCount: query.data?.pages.length ?? 0,
  }
}

export type ThreadMessageDetail = {
  message: ThreadMessageRecord
}

// Single message fetch — used to hydrate a thread panel's root on cold
// deep-links.
export const useThreadMessage = (threadId?: string, messageId?: string) => {
  const apiClient = useApiClient()

  return useQuery<ThreadMessageDetail>({
    placeholderData: keepPreviousData,
    queryKey: threadKeys.message(threadId, messageId),
    queryFn: () => apiClient.get(`/api/v1/messaging/threads/${threadId}/messages/${messageId}`),
    enabled: Boolean(threadId) && Boolean(messageId),
  })
}

/**
 * Rename a conversation. Refused by the server (400 `THREAD_TITLE_FIXED`) for
 * a room's General thread, so the caller renders the message rather than
 * deciding for itself which threads are renameable.
 */
export const useRenameThread = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { threadId: string } & RenameThreadBody) => {
      const { threadId, ...body } = input
      return apiClient.patch<AgentConversationRecord>(
        `/api/v1/agents/threads/${encodeURIComponent(threadId)}/conversation`,
        body,
      )
    },
    onSuccess: (conversation) => {
      queryClient.setQueryData(threadKeys.conversation(conversation.id), conversation)
      void queryClient.invalidateQueries({ queryKey: agentKeys.conversations(conversation.agentId) })
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
    },
  })
}

export const useMarkThreadRead = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: { rootMessageId?: string; lastReadMessageId?: string; threadId: string }) =>
      apiClient.post(`/api/v1/messaging/threads/${input.threadId}/read`, input.rootMessageId
        ? { rootMessageId: input.rootMessageId, lastReadMessageId: input.lastReadMessageId }
        : {}),
    onSuccess: (_result, input) => {
      for (const unreadOnly of [false, true]) {
        const key = threadKeys.activity(unreadOnly)
        queryClient.setQueryData<InfiniteData<ThreadActivityResponse>>(
          key,
          (cache) => markThreadActivityReadInCache(cache, { ...input, unreadOnly }),
        )
      }
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      void queryClient.invalidateQueries({ queryKey: threadKeys.unreadDirectMessages })
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: channelKeys.all })
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
      void queryClient.invalidateQueries({ queryKey: threadKeys.unreadDirectMessages })
    },
  })
}

// Full durable thought log for one run. The bubble's own state is lossy (and
// starts mid-run for anyone who joined late), so the dialog reads the record.
export const useRunThinkingLog = (
  threadId: string | undefined,
  runId: string | null,
) => {
  const apiClient = useApiClient()

  return useQuery<RunThinkingLog>({
    placeholderData: keepPreviousData,
    queryKey: threadKeys.runThinking(threadId, runId),
    queryFn: () => apiClient.get(`/api/v1/messaging/threads/${threadId}/runs/${runId}/thinking`),
    enabled: Boolean(threadId) && Boolean(runId),
  })
}

export { useThreadStream } from './thread-stream'
export { useConversation } from './conversation'
