import { ApiClientError } from '@nessie/client-core'
import { type InfiniteData, keepPreviousData, useInfiniteQuery, useQuery, useQueryClient, } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { useCallback, useMemo } from 'react'
import type { AgentConversationRecord, RenameThreadBody } from '@nessie/schemas'
import type { ThreadMessageRecord } from '../../lib/api-client'
import { agentKeys } from '../agents/keys'
import { invalidateThreadReadProjections } from './read-invalidation'
import { threadKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { fetchThreadMessage, flattenThreadMessagePages, threadMessagesInfiniteQueryOptions } from './queries'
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
    // Root identity changes must never borrow another reply thread's message.
    placeholderData: undefined,
    queryKey: threadKeys.message(threadId, messageId),
    queryFn: () => fetchThreadMessage(apiClient, threadId ?? '', messageId ?? ''),
    enabled: Boolean(threadId) && Boolean(messageId),
  })
}

/**
 * Reads one message on demand, through the same cache entry `useThreadMessage`
 * fills — how a surface that holds only a message's id learns where it lives.
 */
export const useLocateThreadMessage = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useCallback(
    (threadId: string, messageId: string) => queryClient.fetchQuery({
      queryFn: () => fetchThreadMessage(apiClient, threadId, messageId),
      queryKey: threadKeys.message(threadId, messageId),
    }),
    [apiClient, queryClient],
  )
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
        `/api/threads/${encodeURIComponent(threadId)}`,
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
      apiClient.post(`/api/threads/${input.threadId}/read`, input.rootMessageId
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
      invalidateThreadReadProjections(queryClient, input.threadId, input.rootMessageId)
    },
    onError: (_error, input) => {
      invalidateThreadReadProjections(queryClient, input.threadId, input.rootMessageId)
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
    },
  })
}

/**
 * The full log answers 404 to a viewer who may not read the run's thinking —
 * withheld the answer it produced, or not in its thread — and to a run that is
 * not this thread's: the same answer for both, and final for this read.
 */
export const isRunThinkingWithheld = (error: unknown): boolean =>
  error instanceof ApiClientError && error.status === 404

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
    queryFn: () => apiClient.get(`/api/threads/${threadId}/runs/${runId}/thinking`),
    enabled: Boolean(threadId) && Boolean(runId),
    retry: (failures, error) => !isRunThinkingWithheld(error) && failures < 1,
  })
}

export { useThreadStream } from './thread-stream'
export { useConversation } from './conversation'
