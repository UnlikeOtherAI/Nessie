import { useInfiniteQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import {
  EditableSalesStageSchema,
  OutboxItemListSchema,
  OutboxItemSchema,
  OutboxItemSeenResultSchema,
  OutboxRequestSchema,
  OutboxSendAllResultSchema,
  OutboxSummarySchema,
  OutboxTrackingSettingsSchema,
  OutboxVersionDetailSchema,
  OutboxVersionPageSchema,
  SalesRulesSchema,
  type OutboxDeliveryFilter,
  type OutboxItem,
  type OutboxItemList,
  type OutboxMessage,
  type OutboxSendAllInput,
  type OutboxView,
  type SalesRulesUpdate,
  type SalesStageCorrection,
} from '@nessie/schemas'
import { buildQueryString, withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { customerCommsKeys } from './keys'
import type { OutboxEmailSender } from './outbox-model'

const ROOT = '/api/v1/comms/outbox'
const itemPath = (id: string) => `${ROOT}/items/${encodeURIComponent(id)}`
const MOVING_POLL_MS = 4_000
const POLL_MS = 30_000

export const useOutboxEmailSenders = (enabled: boolean) =>
  useApiQuery<{ senders: OutboxEmailSender[] }>({
    enabled,
    path: `${ROOT}/email-senders`,
    queryKey: customerCommsKeys.outboxEmailSenders,
  })

export const useConversationSalesStage = (conversationId: string, streamId: string) => {
  const path = `/api/v1/comms/conversations/${encodeURIComponent(conversationId)}/lifecycle`
  const query = useApiQuery({
    queryFn: async (api) => EditableSalesStageSchema.parse(await api.get(withQueryParams(path, { streamId }))),
    queryKey: customerCommsKeys.conversationLifecycle(conversationId, streamId),
    refetchInterval: 15_000,
  })
  const update = useApiMutation({
    waitForInvalidation: true,
    invalidate: [customerCommsKeys.all],
    mutationFn: (api, input: SalesStageCorrection) => api.patch(path, input),
  })
  return { query, update }
}

export const useSalesLifecycleSettings = () => {
  const key = customerCommsKeys.outboxLifecycle
  const query = useApiQuery({
    queryFn: async (api) => SalesRulesSchema.parse(await api.get(`${ROOT}/lifecycle`)),
    queryKey: key,
  })
  const update = useApiMutation({
    mutationFn: async (api, changes: SalesRulesUpdate) =>
      SalesRulesSchema.parse(await api.patch(`${ROOT}/lifecycle`, changes)),
    onSuccess: async (saved, _v, { queryClient }) => {
      queryClient.setQueryData(key, saved)
      await queryClient.invalidateQueries({ queryKey: customerCommsKeys.all })
    },
  })
  return { query, update }
}

export const useOutboxTrackingSettings = () => {
  const key = [...customerCommsKeys.outbox, 'tracking']
  const query = useApiQuery({
    queryFn: async (api) => OutboxTrackingSettingsSchema.parse(await api.get(`${ROOT}/tracking`)),
    queryKey: key,
  })
  const update = useApiMutation({
    mutationFn: async (api, enabled: boolean) =>
      OutboxTrackingSettingsSchema.parse(await api.patch(`${ROOT}/tracking`, { enabled })),
    onSuccess: async (saved, _v, { queryClient }) => {
      queryClient.setQueryData(key, saved)
      await queryClient.invalidateQueries({ queryKey: customerCommsKeys.outbox })
    },
  })
  return { query, update }
}

export const useOutboxVersions = ({ id, status, contentVersion }: OutboxItem) => {
  const api = useApiClient()
  return useInfiniteQuery({
    queryKey: customerCommsKeys.outboxVersions(id, contentVersion ?? 1, status),
    initialPageParam: null as number | null,
    getNextPageParam: (page: ReturnType<typeof OutboxVersionPageSchema.parse>) => page.nextBefore ?? undefined,
    queryFn: async ({ pageParam }) =>
      OutboxVersionPageSchema.parse(
        await api.get(withQueryParams(`${itemPath(id)}/versions`, { before: pageParam })),
      ),
  })
}

export const useOutboxVersion = (id: string, version: number) =>
  useApiQuery({
    queryFn: async (api) => OutboxVersionDetailSchema.parse(await api.get(`${itemPath(id)}/versions/${version}`)),
    queryKey: customerCommsKeys.outboxVersion(id, version),
  })

export type OutboxListFilter = {
  contactId?: string
  delivery?: OutboxDeliveryFilter
  mine?: boolean
  view?: OutboxView
  request?: string
  conversationId?: string
  lifecycle?: string
  unsent?: boolean
}

export const useOutboxSummary = (enabled = true, mine = false) =>
  useApiQuery({
    enabled,
    queryFn: async (api) => OutboxSummarySchema.parse(await api.get(withQueryParams(`${ROOT}/summary`, { mine }))),
    queryKey: mine ? [...customerCommsKeys.outboxSummary, 'mine'] : customerCommsKeys.outboxSummary,
    refetchInterval: POLL_MS,
  })

export const useOutboxItems = (filter: OutboxListFilter, enabled = true) => {
  const api = useApiClient()
  const query = buildQueryString(filter)
  return useInfiniteQuery({
    enabled,
    staleTime: 10_000,
    queryKey: customerCommsKeys.outboxItems(query),
    initialPageParam: null as string | null,
    getNextPageParam: (page: OutboxItemList) => page.nextCursor ?? undefined,
    refetchInterval: (state) =>
      state.state.data?.pages.some((page) => page.items.some((item) => item.status === 'sending'))
        ? MOVING_POLL_MS
        : POLL_MS,
    queryFn: async ({ pageParam }): Promise<OutboxItemList> =>
      OutboxItemListSchema.parse(await api.get(withQueryParams(`${ROOT}/items`, { ...filter, cursor: pageParam }))),
    select: ({ pages }) => {
      const byId = new Map<string, OutboxItem>()
      for (const page of pages) for (const item of page.items) if (!byId.has(item.id)) byId.set(item.id, item)
      return { items: [...byId.values()], truncated: pages.at(-1)?.truncated ?? false }
    },
  })
}

export const useOutboxItem = (id: string | undefined) =>
  useApiQuery({
    enabled: Boolean(id),
    queryFn: async (api) => OutboxItemSchema.parse(await api.get(itemPath(id!))),
    queryKey: customerCommsKeys.outboxItem(id ?? ''),
    refetchInterval: (state) => (state.state.data?.status === 'sending' ? MOVING_POLL_MS : POLL_MS),
  })

export const useOutboxRequest = (id: string) =>
  useApiQuery({
    queryFn: async (api) => OutboxRequestSchema.parse(await api.get(`${ROOT}/requests/${encodeURIComponent(id)}`)),
    queryKey: customerCommsKeys.outboxRequest(id),
    refetchInterval: POLL_MS,
  })

const itemOf = (value: unknown): OutboxItem => OutboxItemSchema.parse(value)
type Answer = { id: string; expectedRevision: number }

const refreshOutboxOnError = (
  _e: Error, _v: unknown, { queryClient }: { queryClient: ReturnType<typeof useQueryClient> }
) => {
  void queryClient.invalidateQueries({ queryKey: customerCommsKeys.outbox })
}

export const useUpdateOutboxItem = () =>
  useApiMutation({
    mutationFn: async (
      api,
      { id, ...body }: Answer & { message: OutboxMessage; editSession: string; idempotencyKey: string },
    ) => itemOf(await api.patch(itemPath(id), body)),
    onError: refreshOutboxOnError,
    onSuccess: (item, _v, { queryClient }) => {
      queryClient.setQueryData<OutboxItem>(customerCommsKeys.outboxItem(item.id), (current) =>
        current && current.revision > item.revision ? current : item)
      queryClient.setQueriesData<InfiniteData<OutboxItemList>>(
        { queryKey: customerCommsKeys.outboxItems('').slice(0, -1) },
        (list) => list && ({
          ...list,
          pages: list.pages.map((page) => ({
            ...page,
            items: page.items.map((row) => (row.id === item.id && row.revision <= item.revision ? item : row)),
          })),
        }),
      )
    },
  })

const patchOutboxItemInCache = (
  queryClient: ReturnType<typeof useQueryClient>,
  id: string,
  updater: (row: OutboxItem) => OutboxItem,
) => {
  queryClient.setQueryData<OutboxItem>(customerCommsKeys.outboxItem(id), (current) =>
    current ? updater(current) : current)
  queryClient.setQueriesData<InfiniteData<OutboxItemList>>(
    { queryKey: customerCommsKeys.outboxItems('').slice(0, -1) },
    (list) => list && ({
      ...list,
      pages: list.pages.map((page) => ({
        ...page,
        items: page.items.map((row) => (row.id === id ? updater(row) : row)),
      })),
    }),
  )
}

export const useMarkOutboxItemSeen = () =>
  useApiMutation({
    mutationFn: async (api, id: string) =>
      OutboxItemSeenResultSchema.parse(await api.post(`${itemPath(id)}/seen`, {})),
    onSuccess: (result, _v, { queryClient }) => {
      patchOutboxItemInCache(queryClient, result.id, (row) => (
        (row.contentVersion ?? 1) <= result.contentVersion ? { ...row, seen: true } : row
      ))
    },
  })

export const useSendAllOutboxItems = () =>
  useApiMutation({
    mutationFn: async (api, input: OutboxSendAllInput) =>
      OutboxSendAllResultSchema.parse(await api.post(`${ROOT}/send-all`, input)),
    onSuccess: async (_result, _v, { queryClient }) => {
      await queryClient.invalidateQueries({ queryKey: customerCommsKeys.outbox })
    },
  })

const useAnswer = <Body extends Answer>(action: string) =>
  useApiMutation({
    mutationFn: async (api, { id, ...body }: Body) => itemOf(await api.post(`${itemPath(id)}/${action}`, body)),
    onError: refreshOutboxOnError,
    onSuccess: (item, _v, { queryClient }) => {
      patchOutboxItemInCache(queryClient, item.id, (row) => (row.revision <= item.revision ? item : row))
      void queryClient.invalidateQueries({ queryKey: customerCommsKeys.outboxSummary })
    },
  })

export const useSendOutboxItem = () => useAnswer<Answer & { message: OutboxMessage }>('send')
export const useScheduleOutboxItem = () => useAnswer<Answer & { message: OutboxMessage; sendAt: string }>('schedule')
export const useUnscheduleOutboxItem = () => useAnswer<Answer>('unschedule')
export const useSkipOutboxItem = () => useAnswer<Answer>('skip')
export const useRestoreOutboxItem = () => useAnswer<Answer>('restore')
export const useSendBackOutboxItem = () => useAnswer<Answer & { note: string; everyWaiting: boolean }>('send-back')
