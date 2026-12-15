import { useCallback } from 'react'
import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import { z } from 'zod'
import {
  CommsAssigneeListResponseSchema,
  CommsConversationDetailSchema,
  CommsConversationListResponseSchema,
  CommsConversationStartResultSchema,
  CommsEndpointListResponseSchema,
  CommsMessageListResponseSchema,
  EmailDraftPreviewSchema,
  SmsConversationStartResultSchema,
  type CommsConversationDetail,
  type CommsConversationListResponse,
  type CommsConversationState,
  type CommsConversationSummary,
  type CommsMessageListResponse,
  type CommsReplyTranslationSource,
  type CommsTypingInput,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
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
  attachmentIds?: string[]
  translationSource?: CommsReplyTranslationSource
}

export const useCommsEndpoints = (enabled = true) =>
  useApiQuery({
    enabled,
    queryFn: async (api) => CommsEndpointListResponseSchema.parse(await api.get('/api/v1/comms/endpoints')),
    queryKey: customerCommsKeys.endpoints(),
    refetchInterval: (query) =>
      query.state.data?.endpoints.some((endpoint) => endpoint.syncHealthCode === 'catching_up') ? 15_000 : 60_000,
  })

export const useSyncCommsEndpoint = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.all],
    mutationFn: (api, id: string) => api.post(`/api/v1/comms/endpoints/${encodeURIComponent(id)}/sync`, { history: false }),
  })

export const useCommsConversations = (filters: Record<string, string>) => {
  const api = useApiClient()
  return useInfiniteQuery({
    queryKey: customerCommsKeys.conversations(filters),
    refetchInterval: 15_000,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: CommsConversationListResponse) => page.nextCursor,
    queryFn: async ({ pageParam }) =>
      CommsConversationListResponseSchema.parse(
        await api.get(withQueryParams('/api/v1/comms/conversations', { ...filters, cursor: pageParam })),
      ),
  })
}

export const useCommsConversation = (id: string | undefined) => {
  const client = useQueryClient()
  return useApiQuery({
    enabled: Boolean(id),
    queryFn: async (api) => {
      const detail = CommsConversationDetailSchema.parse(
        await api.get(`/api/v1/comms/conversations/${encodeURIComponent(id ?? '')}`),
      )
      void client.invalidateQueries({ queryKey: customerCommsKeys.accountAttention })
      client.setQueriesData<InfiniteData<CommsConversationListResponse>>(
        { queryKey: customerCommsKeys.conversationLists },
        (data) => withConversationUnread(data, detail.conversation.id, detail.conversation.unreadCount),
      )
      return detail
    },
    queryKey: customerCommsKeys.conversation(id ?? ''),
    refetchInterval: 10_000,
  })
}

export const useCommsEarlierMessages = (id: string, firstCursor: string | undefined) => {
  const api = useApiClient()
  return useInfiniteQuery({
    enabled: false,
    queryKey: customerCommsKeys.messages(id),
    initialPageParam: firstCursor ?? '',
    getNextPageParam: (page: CommsMessageListResponse) => page.nextCursor,
    queryFn: async ({ pageParam }) =>
      CommsMessageListResponseSchema.parse(
        await api.get(`/api/v1/comms/conversations/${encodeURIComponent(id)}/messages?before=${encodeURIComponent(pageParam)}`),
      ),
  })
}

export const useCommsAssignees = (id: string | undefined, enabled: boolean) =>
  useApiQuery({
    enabled: Boolean(id && enabled),
    queryFn: async (api) =>
      CommsAssigneeListResponseSchema.parse(
        await api.get(`/api/v1/comms/assignees?conversationId=${encodeURIComponent(id ?? '')}`),
      ),
    queryKey: customerCommsKeys.assignees(id ?? ''),
  })

export const useRetryCommsFiles = () =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.all],
    mutationFn: (api, messageId: string) =>
      api.post<{ retried: number }>(`/api/v1/comms/messages/${encodeURIComponent(messageId)}/attachments/retry`, {}),
  })

export const useCommsMutation = (id: string) => {
  const keys = [customerCommsKeys.conversation(id), customerCommsKeys.all] as const
  const refreshOnError = async (
    _e: Error, _v: unknown, { queryClient }: { queryClient: ReturnType<typeof useQueryClient> }
  ) => {
    await Promise.all(keys.map((queryKey) => queryClient.invalidateQueries({ queryKey })))
  }
  const base = `/api/v1/comms/conversations/${encodeURIComponent(id)}`
  return {
    reply: useApiMutation({
      waitForInvalidation: true,
      invalidate: keys,
      mutationFn: (api, input: CommsReplyInput) =>
        api.post<{ messageId: string; deliveryState: string }>(`${base}/replies`, input),
      onError: refreshOnError,
    }),
    disposition: useApiMutation({
      waitForInvalidation: true,
      invalidate: keys,
      mutationFn: (api, { messageId, expectedRevision, reverse }: {
        messageId: string; expectedRevision: number; reverse: boolean
      }) => {
        const path = `/api/v1/comms/messages/${encodeURIComponent(messageId)}/no-reply-needed`
        const body = { expectedRevision }
        return reverse ? api.delete(path, body) : api.post(path, body)
      },
      onError: refreshOnError,
    }),
    note: useApiMutation({
      waitForInvalidation: true,
      invalidate: keys,
      mutationFn: (api, body: string) => api.post(`${base}/notes`, { body }),
    }),
    retryFiles: useRetryCommsFiles(),
    claim: useApiMutation({
      waitForInvalidation: true,
      invalidate: keys,
      mutationFn: (api, expectedRevision: number) => api.post(`${base}/claim`, { expectedRevision }),
    }),
    update: useApiMutation({
      waitForInvalidation: true,
      invalidate: keys,
      mutationFn: (api, input: { expectedRevision: number; state?: CommsState; assignedUserId?: string | null }) =>
        api.patch(base, input),
    }),
    resume: useApiMutation({
      waitForInvalidation: true,
      invalidate: keys,
      mutationFn: async (api, expectedRevision: number) =>
        RevisionSchema.parse(await api.post(`${base}/automation/resume`, { expectedRevision })),
      onError: refreshOnError,
    }),
  }
}

export const useCommsTypingSignal = (conversationId: string) => {
  const api = useApiClient()
  return useCallback((input: CommsTypingInput) => {
    void api.post(`/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/typing`, input)
      .catch(() => undefined)
  }, [api, conversationId])
}

export const useStartSmsConversation = () =>
  useApiMutation({
    mutationFn: async (api, input: { endpointId: string; to: string; body: string; idempotencyKey: string }) =>
      SmsConversationStartResultSchema.parse(await api.post('/api/v1/comms/sms/conversations', input)),
    onError: () => undefined,
    onSettled: async (_d, _e, _v, { queryClient }) => {
      await queryClient.invalidateQueries({ queryKey: customerCommsKeys.all })
    },
  })

export const useStartEmailConversation = () =>
  useApiMutation({
    mutationFn: async (api, input: {
      endpointId: string; to: string; subject: string; body: string; attachmentIds: string[]; idempotencyKey: string
    }) => CommsConversationStartResultSchema.parse(await api.post('/api/v1/comms/email/conversations', input)),
    onError: () => undefined,
    onSettled: async (_d, _e, _v, { queryClient }) => {
      await queryClient.invalidateQueries({ queryKey: customerCommsKeys.all })
    },
  })

export const useCommsDraftApproval = (conversationId: string) =>
  useApiQuery({
    gcTime: 0,
    placeholderData: undefined,
    queryFn: async (api) =>
      EmailDraftPreviewSchema.parse(await api.get(`/api/v1/comms/conversations/${conversationId}/draft-approval`)),
    queryKey: customerCommsKeys.draftApproval(conversationId),
    retry: false,
    staleTime: 0,
  })
