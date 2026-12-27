import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  OutreachBatchPageSchema,
  OutreachBatchReviewResultSchema,
  OutreachBatchSchema,
  OutreachRecipientPageSchema,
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
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useOutreachTemplates as useTemplates } from '../comms-outreach-templates/hooks'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'

const ROOT = '/api/v1/comms/outreach'
const batchPath = (id: string) => `${ROOT}/batches/${encodeURIComponent(id)}`
const MOVING_POLL_MS = 4_000
const LIST_POLL_MS = 30_000
const moving = (status: OutreachBatchSummary['status'] | undefined) => status === 'sending'
const batchOf = (value: unknown): OutreachBatch => OutreachBatchSchema.parse(value)

export type OutreachBatchFilter = { conversationId?: string; recordId?: string }

const filterKey = (filter: OutreachBatchFilter) =>
  filter.conversationId ? `conversation:${filter.conversationId}` : filter.recordId ? `record:${filter.recordId}` : 'all'

export const useOutreachBatches = (filter: OutreachBatchFilter = {}, enabled = true) => {
  const api = useApiClient()
  return useInfiniteQuery({
    enabled,
    queryKey: customerCommsKeys.outreachBatches(filterKey(filter)),
    initialPageParam: null as string | null,
    getNextPageParam: (page: OutreachBatchPage) => page.meta.nextCursor ?? null,
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.pages.some((page) => page.rows.some((row) => moving(row.status)))
        ? MOVING_POLL_MS
        : LIST_POLL_MS,
    queryFn: async ({ pageParam }): Promise<OutreachBatchPage> =>
      OutreachBatchPageSchema.parse(
        await api.get(withQueryParams(`${ROOT}/batches`, { ...filter, cursor: pageParam })),
      ),
  })
}

export const useOutreachBatch = (id: string | null) =>
  useApiQuery<OutreachBatch>({
    enabled: Boolean(id),
    queryFn: async (api) => batchOf(await api.get(batchPath(id ?? ''))),
    queryKey: customerCommsKeys.outreachBatch(id ?? ''),
    refetchInterval: (query) => (moving(query.state.data?.status) ? MOVING_POLL_MS : false),
  })

export const useOutreachRecipients = (id: string, state: OutreachRecipientState | null, query: string) => {
  const api = useApiClient()
  return useInfiniteQuery({
    queryKey: customerCommsKeys.outreachRecipients(id, state ?? 'all', query),
    initialPageParam: null as string | null,
    getNextPageParam: (page: OutreachRecipientPage) => page.meta.nextCursor ?? null,
    placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }): Promise<OutreachRecipientPage> =>
      OutreachRecipientPageSchema.parse(
        await api.get(withQueryParams(`${batchPath(id)}/recipients`, { state, q: query.trim(), cursor: pageParam })),
      ),
  })
}

export const useOutreachTemplates = (channel: OutreachChannel | null) =>
  useTemplates({ channel: channel ?? undefined, enabled: channel !== null })

const useSettleOutreachMutation = <TInput>(
  mutationFn: (api: ReturnType<typeof useApiClient>, input: TInput) => Promise<OutreachBatch>,
) =>
  useApiMutation({
    mutationFn,
    onSuccess: async (batch, _v, { queryClient }) => {
      queryClient.setQueryData(customerCommsKeys.outreachBatch(batch.id), batch)
      await queryClient.invalidateQueries({ queryKey: customerCommsKeys.outreach })
    },
  })

export const useCreateOutreachBatch = () =>
  useSettleOutreachMutation<OutreachBatchCreate>(async (api, input) => batchOf(await api.post(`${ROOT}/batches`, input)))

export const useUpdateOutreachBatch = () =>
  useApiMutation({
    mutationFn: async (api, { id, patch }: { id: string; patch: OutreachBatchUpdate }) =>
      batchOf(await api.patch(batchPath(id), patch)),
    onError: async (error, { id }, { queryClient }) => {
      // Drafts do not poll. Read the other editor's version before offering Retry.
      if (error instanceof ApiClientError && error.code === 'OUTREACH_REVISION_CONFLICT') {
        await queryClient.invalidateQueries({ queryKey: customerCommsKeys.outreachBatch(id) })
      }
    },
    onSuccess: async (batch, _v, { queryClient }) => {
      queryClient.setQueryData(customerCommsKeys.outreachBatch(batch.id), batch)
      await queryClient.invalidateQueries({ queryKey: customerCommsKeys.outreachBatches('all') })
    },
  })

export const useReviewOutreachBatch = () =>
  useApiMutation({
    mutationFn: async (api, { id, restart }: { id: string; restart?: boolean }): Promise<OutreachBatchReviewResult> =>
      OutreachBatchReviewResultSchema.parse(
        await api.post(`${batchPath(id)}/review`, restart ? { restart: true } : {}),
      ),
    onSuccess: (result, _v, { queryClient }) => {
      queryClient.setQueryData(customerCommsKeys.outreachBatch(result.batch.id), result.batch)
    },
  })

export const useSendOutreachBatch = () =>
  useSettleOutreachMutation<{ expectedRevision: number; id: string }>(async (api, { expectedRevision, id }) =>
    batchOf(await api.post(`${batchPath(id)}/send`, { expectedRevision })))

export const useCancelOutreachBatch = () =>
  useSettleOutreachMutation<string>(async (api, id) => batchOf(await api.post(`${batchPath(id)}/cancel`, {})))

export const useResumeOutreachBatch = () =>
  useSettleOutreachMutation<string>(async (api, id) => batchOf(await api.post(`${batchPath(id)}/resume`, {})))
