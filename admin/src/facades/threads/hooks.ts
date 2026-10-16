import { hashKey, type InfiniteData, type QueryKey, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import { useCallback, useMemo, useRef, useSyncExternalStore } from 'react'
import type { AgentConversationRecord, RenameThreadBody } from '@nessie/schemas'
import type { ThreadMessageRecord } from '../../lib/api-client'
import { agentKeys } from '../agents/keys'
import { invalidateThreadReadProjections } from './read-invalidation'
import { threadKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useLayerRead } from '../../providers/LayerReadActivityProvider'
import { fetchThreadMessage, flattenThreadMessagePages, threadMessagesInfiniteQueryOptions } from './queries'
import { markThreadActivityReadInCache, type ThreadActivityResponse } from './activity-hooks'
import { isThreadReadPresentationWithheld } from './message-read-reconciliation'

/** Project the existing exact-query recovery receipt; never copy or clear bodies. */
const useThreadReadReconciliation = (key: QueryKey): boolean => {
  const client = useQueryClient()
  const keyRef = useRef(key)
  keyRef.current = key
  const subscribe = useCallback((changed: () => void) => client.getQueryCache().subscribe((event) => {
    if (event.query.queryHash === hashKey(keyRef.current)) changed()
  }), [client])
  const snapshot = useCallback(() => isThreadReadPresentationWithheld(client, keyRef.current), [client])
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}

export const useThreadMessages = (threadId?: string, options?: { refetchInterval?: number }) => {
  const apiClient = useApiClient()
  const read = threadMessagesInfiniteQueryOptions(apiClient, threadId ?? '')
  const enabled = useLayerRead(read.queryKey, Boolean(threadId))
  const pendingReconciliation = useThreadReadReconciliation(read.queryKey)
  const query = useInfiniteQuery({
    ...read,
    // Reuse this thread's cache; never paint another conversation's messages.
    placeholderData: undefined,
    enabled,
    refetchInterval: options?.refetchInterval,
    refetchIntervalInBackground: false,
  })
  const messages = useMemo(() => flattenThreadMessagePages(query.data), [query.data])
  return {
    ...query,
    data: pendingReconciliation ? [] : messages,
    isLoading: query.isLoading || pendingReconciliation && !query.isError,
    isPending: query.isPending || pendingReconciliation && !query.isError,
    isSuccess: query.isSuccess && !pendingReconciliation,
    pageCount: query.data?.pages.length ?? 0,
  }
}

// Replies of one root message within a thread (#233 reply threads).
export const useThreadReplies = (threadId?: string, rootMessageId?: string) => {
  const apiClient = useApiClient()
  const read = threadMessagesInfiniteQueryOptions(apiClient, threadId ?? '', rootMessageId)
  const enabled = useLayerRead(read.queryKey, Boolean(threadId && rootMessageId))
  const pendingReconciliation = useThreadReadReconciliation(read.queryKey)
  const query = useInfiniteQuery({
    ...read,
    // A reply panel must belong to its own root while the network catches up.
    placeholderData: undefined,
    enabled,
  })
  const messages = useMemo(() => flattenThreadMessagePages(query.data), [query.data])
  return {
    ...query,
    data: pendingReconciliation ? [] : messages,
    isLoading: query.isLoading || pendingReconciliation && !query.isError,
    isPending: query.isPending || pendingReconciliation && !query.isError,
    isSuccess: query.isSuccess && !pendingReconciliation,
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
  const key = threadKeys.message(threadId, messageId)
  const enabled = useLayerRead(key, Boolean(threadId && messageId))
  const pendingReconciliation = useThreadReadReconciliation(key)
  const query = useQuery<ThreadMessageDetail>({
    // Root identity changes must never borrow another reply thread's message.
    placeholderData: undefined,
    queryKey: key,
    queryFn: () => fetchThreadMessage(apiClient, threadId ?? '', messageId ?? ''),
    enabled,
  })
  return { ...query, data: pendingReconciliation ? undefined : query.data,
    isLoading: query.isLoading || pendingReconciliation && !query.isError,
    isPending: query.isPending || pendingReconciliation && !query.isError,
    isSuccess: query.isSuccess && !pendingReconciliation }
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
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot,
        predicate: (query) => query.queryKey.length > 3 })
    },
    onError: (_error, input) => {
      invalidateThreadReadProjections(queryClient, input.threadId, input.rootMessageId)
      void queryClient.invalidateQueries({ queryKey: threadKeys.activityRoot })
    },
  })
}

export { useThreadStream } from './thread-stream'
export { useConversation } from './conversation'
