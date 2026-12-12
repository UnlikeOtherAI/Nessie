import { useCallback } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { useMutation } from '../../providers/useContentMutation'
import {
  CommsAssigneeListResponseSchema,
  CommsConversationDetailSchema,
  EmailDraftPreviewSchema,
  CommsConversationListResponseSchema,
  CommsMessageListResponseSchema,
  CommsEndpointListResponseSchema,
  SmsConversationStartResultSchema,
  CommsConversationStartResultSchema,
  type CommsConversationDetail,
  type CommsConversationListResponse,
  type CommsMessageListResponse,
  type CommsConversationState,
  type CommsConversationSummary,
  type CommsReplyTranslationSource,
  type CommsTypingInput,
} from '@nessie/schemas'
import { z } from 'zod'
import { useApiClient } from '../../providers/ApiClientProvider'
import { customerCommsKeys } from './keys'
import { withConversationUnread } from './unread'

const RevisionSchema = z.object({ revision: z.number().int().positive() })

export type CommsView = 'mine' | 'unassigned' | 'all'
export type CommsState = CommsConversationState
export type CommsConversation = CommsConversationSummary
export type CommsDetail = CommsConversationDetail
export type CommsReplyInput = {
  expectedRevision: number
  expectedSendFenceRevision: number
  streamId: string
  inReplyToMessageId: string
  idempotencyKey: string
  body: string
  /** Finished uploads sent with the words; email and Facebook only. */
  attachmentIds?: string[]
  /** Operator-language source retained beside a translated client-facing body. */
  translationSource?: CommsReplyTranslationSource
}

export const useCommsEndpoints = (enabled = true) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: customerCommsKeys.endpoints(),
    queryFn: async () => CommsEndpointListResponseSchema.parse(await api.get('/api/v1/comms/endpoints')),
    refetchInterval: (query) => query.state.data?.endpoints.some((endpoint) =>
      endpoint.syncHealthCode === 'catching_up') ? 15_000 : 60_000,
  })
}

export const useSyncCommsEndpoint = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.post(`/api/v1/comms/endpoints/${encodeURIComponent(id)}/sync`, { history: false }),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: customerCommsKeys.all }),
      ])
    },
  })
}

export const useCommsConversations = (filters: Record<string, string>) => {
  const api = useApiClient()
  return useInfiniteQuery({
    queryKey: customerCommsKeys.conversations(filters),
    refetchInterval: 15_000,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: CommsConversationListResponse) => page.nextCursor,
    queryFn: async ({ pageParam }) => CommsConversationListResponseSchema.parse(await api.get(
      `/api/v1/comms/conversations?${new URLSearchParams({
        ...filters,
        ...(pageParam ? { cursor: pageParam } : {}),
      })}`,
    )),
  })
}

export const useCommsConversation = (id: string | undefined) => {
  const api = useApiClient()
  const client = useQueryClient()
  return useQuery({
    enabled: Boolean(id),
    queryKey: customerCommsKeys.conversation(id ?? ''),
    refetchInterval: 10_000,
    queryFn: async () => {
      // Reading the conversation is opening it: the server moves this
      // person's read marker, and every cached list row takes the count it
      // answers with (inbox.md §2).
      const detail = CommsConversationDetailSchema.parse(await api.get(
        `/api/v1/comms/conversations/${encodeURIComponent(id ?? '')}`,
      ))
      void client.invalidateQueries({ queryKey: customerCommsKeys.accountAttention })
      client.setQueriesData<InfiniteData<CommsConversationListResponse>>(
        { queryKey: customerCommsKeys.conversationLists },
        (data) => withConversationUnread(data, detail.conversation.id, detail.conversation.unreadCount),
      )
      return detail
    },
  })
}

export const useCommsEarlierMessages = (id: string, firstCursor: string | undefined) => {
  const api = useApiClient()
  return useInfiniteQuery({
    enabled: false,
    queryKey: customerCommsKeys.messages(id),
    initialPageParam: firstCursor ?? '',
    getNextPageParam: (page: CommsMessageListResponse) => page.nextCursor,
    queryFn: async ({ pageParam }) => CommsMessageListResponseSchema.parse(await api.get(
      `/api/v1/comms/conversations/${encodeURIComponent(id)}/messages?before=${encodeURIComponent(pageParam)}`,
    )),
  })
}

export const useCommsAssignees = (id: string | undefined, enabled: boolean) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(id && enabled),
    queryKey: customerCommsKeys.assignees(id ?? ''),
    queryFn: async () => CommsAssigneeListResponseSchema.parse(await api.get(
      `/api/v1/comms/assignees?conversationId=${encodeURIComponent(id ?? '')}`,
    )),
  })
}

export const useRetryCommsFiles = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: (messageId: string) => api.post<{ retried: number }>(
      `/api/v1/comms/messages/${encodeURIComponent(messageId)}/attachments/retry`, {},
    ),
    onSuccess: () => client.invalidateQueries({ queryKey: customerCommsKeys.all }),
  })
}

export const useCommsMutation = (id: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  const refresh = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: customerCommsKeys.conversation(id) }),
      client.invalidateQueries({ queryKey: customerCommsKeys.all }),
    ])
  }
  const base = `/api/v1/comms/conversations/${encodeURIComponent(id)}`
  return {
    reply: useMutation({
      mutationFn: (input: CommsReplyInput) => api.post<{
        messageId: string; deliveryState: string
      }>(`${base}/replies`, input),
      onSuccess: refresh,
      onError: refresh,
    }),
    disposition: useMutation({
      mutationFn: ({ messageId, expectedRevision, reverse }: {
        messageId: string; expectedRevision: number; reverse: boolean
      }) => {
        const path = `/api/v1/comms/messages/${encodeURIComponent(messageId)}/no-reply-needed`
        const body = { expectedRevision }
        return reverse ? api.delete(path, body) : api.post(path, body)
      },
      onSuccess: refresh,
      onError: refresh,
    }),
    note: useMutation({
      mutationFn: (body: string) => api.post(`${base}/notes`, { body }),
      onSuccess: refresh,
    }),
    /** Asks again for a customer's files whose download was given up on. */
    retryFiles: useRetryCommsFiles(),
    claim: useMutation({
      mutationFn: (expectedRevision: number) => api.post(`${base}/claim`, { expectedRevision }),
      onSuccess: refresh,
    }),
    update: useMutation({
      mutationFn: (input: { expectedRevision: number; state?: CommsState; assignedUserId?: string | null }) =>
        api.patch(base, input),
      onSuccess: refresh,
    }),
    /** Hands the conversation back to its agent; the refusal renders on the agent line. */
    resume: useMutation({
      mutationFn: async (expectedRevision: number) => RevisionSchema.parse(
        await api.post(`${base}/automation/resume`, { expectedRevision }),
      ),
      onSuccess: refresh,
      onError: refresh,
    }),
  }
}

/**
 * The typing bubble a Facebook or Instagram customer sees. A signal is
 * advisory: one that fails leaves nothing to put right and nobody to tell —
 * Meta drops the bubble by itself — so it is neither retried nor shown.
 */
export const useCommsTypingSignal = (conversationId: string) => {
  const api = useApiClient()
  return useCallback((input: CommsTypingInput) => {
    void api.post(`/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/typing`, input)
      .catch(() => undefined)
  }, [api, conversationId])
}

/** Text a customer first from an SMS channel; the result names the conversation it opened or already had. */
export const useStartSmsConversation = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: { endpointId: string; to: string; body: string; idempotencyKey: string }) =>
      SmsConversationStartResultSchema.parse(await api.post('/api/v1/comms/sms/conversations', input)),
    // The dialog says what was refused, in place; a toast would say it twice, and vaguer.
    onError: () => undefined,
    onSettled: async () => { await client.invalidateQueries({ queryKey: customerCommsKeys.all }) },
  })
}

export const useStartEmailConversation = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async (input: { endpointId: string; to: string; subject: string; body: string;
      attachmentIds: string[]; idempotencyKey: string }) =>
      CommsConversationStartResultSchema.parse(await api.post('/api/v1/comms/email/conversations', input)),
    onError: () => undefined,
    onSettled: async () => { await client.invalidateQueries({ queryKey: customerCommsKeys.all }) },
  })
}

/** The exact pinned Inbox draft, without a channel-membership or cached-body fallback. */
export const useCommsDraftApproval = (conversationId: string) => {
  const api = useApiClient()
  return useQuery({
    queryKey: customerCommsKeys.draftApproval(conversationId),
    queryFn: async () => EmailDraftPreviewSchema.parse(
      await api.get(`/api/v1/comms/conversations/${conversationId}/draft-approval`)),
    placeholderData: undefined, gcTime: 0, staleTime: 0, retry: false,
  })
}
