import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  MessageTemplatesResponseSchema,
  OutreachBatchPageSchema,
  OutreachBatchSchema,
  OutreachBatchReviewResultSchema,
  OutreachRecipientPageSchema,
  type MessageTemplate,
  type OutreachBatch,
  type OutreachBatchCreate,
  type OutreachBatchPage,
  type OutreachBatchReviewResult,
  type OutreachBatchSummary,
  type OutreachBatchUpdate,
  type OutreachChannel,
  type OutreachRecipientPage,
  type OutreachRecipientState,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { customerCommsKeys } from './keys'

/**
 * Clients › Outreach (docs/standards/outreach.md). The server answers the team
 * the reader is in; nothing here names one. Every outreach screen and doorway
 * reads through these hooks, and every button is one of these mutations.
 */
const ROOT = '/api/comms/outreach'
const batchPath = (id: string) => `${ROOT}/batches/${encodeURIComponent(id)}`

/** A batch that is going out changes by the second; everything else by the minute. */
const MOVING_POLL_MS = 4_000
const LIST_POLL_MS = 30_000

const moving = (status: OutreachBatchSummary['status'] | undefined) => status === 'sending'

/** Narrows the list to what a doorway asks about: one conversation's batches, or one CRM record's. */
export type OutreachBatchFilter = { conversationId?: string; recordId?: string }

const filterKey = (filter: OutreachBatchFilter) =>
  filter.conversationId ? `conversation:${filter.conversationId}` : filter.recordId ? `record:${filter.recordId}` : 'all'

/** The team's batches, newest first, a page at a time. */
export const useOutreachBatches = (filter: OutreachBatchFilter = {}, enabled = true) => {
  const api = useApiClient()
  return useInfiniteQuery({
    enabled,
    queryKey: customerCommsKeys.outreachBatches(filterKey(filter)),
    initialPageParam: null as string | null,
    getNextPageParam: (page: OutreachBatchPage) => page.meta.nextCursor ?? null,
    placeholderData: keepPreviousData,
    refetchInterval: (query) => (query.state.data?.pages.some((page) => page.rows.some((row) => moving(row.status)))
      ? MOVING_POLL_MS : LIST_POLL_MS),
    queryFn: async ({ pageParam }): Promise<OutreachBatchPage> => {
      const params = new URLSearchParams()
      if (filter.conversationId) params.set('conversationId', filter.conversationId)
      if (filter.recordId) params.set('recordId', filter.recordId)
      if (pageParam) params.set('cursor', pageParam)
      const query = params.toString()
      return OutreachBatchPageSchema.parse(await api.get(`${ROOT}/batches${query ? `?${query}` : ''}`))
    },
  })
}

/** One batch with its wording, audience and renderings. */
export const useOutreachBatch = (id: string | null) => {
  const api = useApiClient()
  return useQuery<OutreachBatch>({
    enabled: Boolean(id),
    queryKey: customerCommsKeys.outreachBatch(id ?? ''),
    refetchInterval: (query) => (moving(query.state.data?.status) ? MOVING_POLL_MS : false),
    queryFn: async () => batchOf(await api.get(batchPath(id ?? ''))),
  })
}

/** Who a batch went to, by what became of each message, a page at a time. */
export const useOutreachRecipients = (id: string, state: OutreachRecipientState | null, query: string) => {
  const api = useApiClient()
  return useInfiniteQuery({
    queryKey: customerCommsKeys.outreachRecipients(id, state ?? 'all', query),
    initialPageParam: null as string | null,
    getNextPageParam: (page: OutreachRecipientPage) => page.meta.nextCursor ?? null,
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }): Promise<OutreachRecipientPage> => {
      const params = new URLSearchParams()
      if (state) params.set('state', state)
      if (query.trim()) params.set('q', query.trim())
      if (pageParam) params.set('cursor', pageParam)
      const search = params.toString()
      return OutreachRecipientPageSchema.parse(await api.get(`${batchPath(id)}/recipients${search ? `?${search}` : ''}`))
    },
  })
}

/** The team's templates that have wording for one channel: what a batch on it may be sent as. */
export const useOutreachTemplates = (channel: OutreachChannel | null) => {
  const api = useApiClient()
  return useQuery<MessageTemplate[]>({
    enabled: channel !== null,
    queryKey: customerCommsKeys.outreachTemplates(channel ?? ''),
    queryFn: async () => MessageTemplatesResponseSchema.parse(
      await api.get(`${ROOT}/templates?channel=${encodeURIComponent(channel ?? '')}`)).templates,
  })
}

/** After any write: the answer is the batch as it stands, and everything that names batches reads again. */
const useSettle = () => {
  const client = useQueryClient()
  return async (batch: OutreachBatch) => {
    client.setQueryData(customerCommsKeys.outreachBatch(batch.id), batch)
    await client.invalidateQueries({ queryKey: customerCommsKeys.outreach })
    return batch
  }
}

/** A batch route answers the batch itself. */
const batchOf = (value: unknown): OutreachBatch => OutreachBatchSchema.parse(value)

export const useCreateOutreachBatch = () => {
  const api = useApiClient()
  const settle = useSettle()
  return useMutation({
    mutationFn: async (input: OutreachBatchCreate) => settle(batchOf(await api.post(`${ROOT}/batches`, input))),
  })
}

/** A draft's own fields, at the revision the page holds; the server refuses a stale one. */
export const useUpdateOutreachBatch = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: OutreachBatchUpdate }) => {
      const batch = batchOf(await api.patch(batchPath(id), patch))
      client.setQueryData(customerCommsKeys.outreachBatch(batch.id), batch)
      return batch
    },
    onSuccess: () => client.invalidateQueries({ queryKey: customerCommsKeys.outreachBatches('all') }),
  })
}

/**
 * One Review step: reads the next slice of the audience as the person asking
 * and, once everyone is known, renders and prices it. The caller asks again
 * until the preview is there.
 */
export const useReviewOutreachBatch = () => {
  const api = useApiClient()
  const client = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, restart }: { id: string; restart?: boolean }): Promise<OutreachBatchReviewResult> => {
      const result = OutreachBatchReviewResultSchema.parse(
        await api.post(`${batchPath(id)}/review`, restart ? { restart: true } : {}))
      // The batch as Review left it — its audience and renderings — is the one Send is pressed on.
      client.setQueryData(customerCommsKeys.outreachBatch(result.batch.id), result.batch)
      return result
    },
  })
}

/** The person's own Send of the batch at the revision they reviewed. */
export const useSendOutreachBatch = () => {
  const api = useApiClient()
  const settle = useSettle()
  return useMutation({
    mutationFn: async ({ expectedRevision, id }: { expectedRevision: number; id: string }) =>
      settle(batchOf(await api.post(`${batchPath(id)}/send`, { expectedRevision }))),
  })
}

export const useCancelOutreachBatch = () => {
  const api = useApiClient()
  const settle = useSettle()
  return useMutation({
    mutationFn: async (id: string) => settle(batchOf(await api.post(`${batchPath(id)}/cancel`, {}))),
  })
}

/** Resume a batch that waits for a person: credits topped up, or access confirmed again. */
export const useResumeOutreachBatch = () => {
  const api = useApiClient()
  const settle = useSettle()
  return useMutation({
    mutationFn: async (id: string) => settle(batchOf(await api.post(`${batchPath(id)}/resume`, {}))),
  })
}
