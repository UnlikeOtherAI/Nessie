import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query'
import {
  OutboxItemListSchema,
  OutboxItemSchema,
  OutboxTrackingSettingsSchema,
  OutboxRequestSchema,
  OutboxSummarySchema,
  OutboxVersionDetailSchema,
  OutboxVersionPageSchema,
  EditableSalesStageSchema, SalesRulesSchema, type SalesRulesUpdate, type SalesStageCorrection,
  type OutboxDeliveryFilter,
  type OutboxItem,
  type OutboxItemList,
  type OutboxMessage,
  type OutboxView,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { useMutation } from '../../providers/useContentMutation'
import { customerCommsKeys } from './keys'

/**
 * Clients › Outbox (docs/standards/clients-outbox.md). The server answers the
 * team the reader is in and only the items they may read; nothing here names
 * a team. Every Outbox screen, card and doorway reads through these hooks,
 * and every answer is one of these mutations.
 */
const ROOT = '/api/comms/outbox'
export const useOutboxEmailSenders = (enabled: boolean) => {
  const api = useApiClient()
  return useQuery({ enabled, queryKey: [...customerCommsKeys.outbox, 'email-senders'],
    queryFn: () => api.get<{ senders: { id: string; address: string; label: string; signatureAccountId: string; privateMailbox: boolean }[] }>(ROOT + '/email-senders') })
}

export const useConversationSalesStage = (conversationId: string, streamId: string) => {
  const api = useApiClient()
  const client = useQueryClient()
  const path = `/api/comms/conversations/${encodeURIComponent(conversationId)}/lifecycle`
  const query = useQuery({
    queryKey: customerCommsKeys.conversationLifecycle(conversationId, streamId),
    queryFn: async () => EditableSalesStageSchema.parse(await api.get(path + '?' + new URLSearchParams({ streamId }))),
    refetchInterval: 15_000,
  })
  const update = useMutation({
    mutationFn: (input: SalesStageCorrection) => api.patch(path, input),
    onSuccess: () => client.invalidateQueries({ queryKey: customerCommsKeys.all }),
  })
  return { query, update }
}
export const useSalesLifecycleSettings = () => {
  const api = useApiClient()
  const client = useQueryClient()
  const key = customerCommsKeys.outboxLifecycle
  const query = useQuery({ queryKey: key, queryFn: async () => SalesRulesSchema.parse(await api.get(ROOT + '/lifecycle')) })
  const update = useMutation({
    mutationFn: async (changes: SalesRulesUpdate) => SalesRulesSchema.parse(await api.patch(ROOT + '/lifecycle', changes)),
    onSuccess: async saved => {
      client.setQueryData(key, saved)
      await client.invalidateQueries({ queryKey: customerCommsKeys.all })
    },
  })
  return { query, update }
}
export const useOutboxTrackingSettings = () => {
  const api = useApiClient()
  const client = useQueryClient()
  const key = [...customerCommsKeys.outbox, 'tracking']
  const query = useQuery({ queryKey: key, queryFn: async () =>
    OutboxTrackingSettingsSchema.parse(await api.get(ROOT + '/tracking')) })
  const update = useMutation({ mutationFn: async (enabled: boolean) =>
    OutboxTrackingSettingsSchema.parse(await api.patch(ROOT + '/tracking', { enabled })),
    onSuccess: async (saved) => {
      client.setQueryData(key, saved)
      await client.invalidateQueries({ queryKey: customerCommsKeys.outbox })
    },
  })
  return { query, update }
}

const itemPath = (id: string) => `${ROOT}/items/${encodeURIComponent(id)}`

export const useOutboxVersions = ({ id, status, contentVersion }: OutboxItem) => {
  const api = useApiClient()
  return useInfiniteQuery({ queryKey: customerCommsKeys.outboxVersions(id, contentVersion ?? 1, status),
    initialPageParam: null as number | null,
    getNextPageParam: (page: ReturnType<typeof OutboxVersionPageSchema.parse>) => page.nextBefore ?? undefined,
    queryFn: async ({ pageParam }) => OutboxVersionPageSchema.parse(await api.get(
      itemPath(id) + '/versions' + (pageParam === null ? '' : '?before=' + pageParam))) })
}

export const useOutboxVersion = (id: string, version: number) => {
  const api = useApiClient()
  return useQuery({ queryKey: customerCommsKeys.outboxVersion(id, version),
    queryFn: async () => OutboxVersionDetailSchema.parse(await api.get(itemPath(id) + '/versions/' + version)) })
}

/** A message being sent changes by the second; everything else as agents prepare, by the half minute. */
const MOVING_POLL_MS = 4_000
const POLL_MS = 30_000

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

const filterQuery = (filter: OutboxListFilter): string => {
  const params = new URLSearchParams()
  if (filter.mine) params.set('mine', 'true')
  if (filter.view) params.set('view', filter.view)
  if (filter.delivery) params.set('delivery', filter.delivery)
  if (filter.request) params.set('request', filter.request)
  if (filter.lifecycle) params.set('lifecycle', filter.lifecycle)
  if (filter.unsent) params.set('unsent', 'true')
  if (filter.conversationId) params.set('conversationId', filter.conversationId)
  if (filter.contactId) params.set('contactId', filter.contactId)
  return params.toString()
}

/** The menu's counts and the requests with messages waiting. */
export const useOutboxSummary = (enabled = true, mine = false) => {
  const api = useApiClient()
  return useQuery({
    enabled,
    queryKey: mine ? [...customerCommsKeys.outboxSummary, 'mine'] : customerCommsKeys.outboxSummary,
    refetchInterval: POLL_MS,
    queryFn: async () => OutboxSummarySchema.parse(await api.get(`${ROOT}/summary${mine ? '?mine=true' : ''}`)),
  })
}

/** Refresh from page one so a send or reply can move a row across a former cursor. */
export const useOutboxItems = (filter: OutboxListFilter, enabled = true) => {
  const api = useApiClient()
  const query = filterQuery(filter)
  return useInfiniteQuery({
    enabled,
    queryKey: customerCommsKeys.outboxItems(query),
    initialPageParam: null as string | null,
    getNextPageParam: (page: OutboxItemList) => page.nextCursor ?? undefined,
    refetchInterval: state => state.state.data?.pages.some(page => page.items.some(item => item.status === 'sending'))
      ? MOVING_POLL_MS : POLL_MS,
    queryFn: async ({ pageParam }): Promise<OutboxItemList> => {
      const params = new URLSearchParams(query)
      if (pageParam) params.set('cursor', pageParam)
      return OutboxItemListSchema.parse(await api.get(`${ROOT}/items${params.size ? `?${params}` : ''}`))
    },
    select: ({ pages }) => {
      const byId = new Map<string, OutboxItem>()
      for (const page of pages) for (const item of page.items) if (!byId.has(item.id)) byId.set(item.id, item)
      return { items: [...byId.values()], truncated: pages.at(-1)?.truncated ?? false }
    },
  })
}

export const useOutboxItem = (id: string | undefined) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(id),
    queryKey: customerCommsKeys.outboxItem(id ?? ''),
    refetchInterval: (state) => (state.state.data?.status === 'sending' ? MOVING_POLL_MS : POLL_MS),
    queryFn: async () => OutboxItemSchema.parse(await api.get(itemPath(id!))),
  })
}

/** A request for its card in the conversation it came from: counts as this reader sees them. */
export const useOutboxRequest = (id: string) => {
  const api = useApiClient()
  return useQuery({
    queryKey: customerCommsKeys.outboxRequest(id),
    refetchInterval: POLL_MS,
    queryFn: async () => OutboxRequestSchema.parse(await api.get(`${ROOT}/requests/${encodeURIComponent(id)}`)),
  })
}

/** Every answer lands the item where it now is, then refreshes the counts, lists and cards together. */
const useSettle = () => {
  const client = useQueryClient()
  return async (item: OutboxItem): Promise<OutboxItem> => {
    client.setQueryData(customerCommsKeys.outboxItem(item.id), item)
    await client.invalidateQueries({ queryKey: customerCommsKeys.outbox })
    return item
  }
}

/** A refused answer still refreshes: the item may have moved (a send that did not leave is back in review). */
const useRefreshOnError = () => {
  const client = useQueryClient()
  return () => { void client.invalidateQueries({ queryKey: customerCommsKeys.outbox }) }
}

const itemOf = (value: unknown): OutboxItem => OutboxItemSchema.parse(value)

type Answer = { id: string; expectedRevision: number }

/**
 * A person's edit while it waits; lands only the item, so typing never
 * reorders the list. A refused edit refreshes, so a version somebody else
 * saved is what the reviewer reads next.
 */
export const useUpdateOutboxItem = () => {
  const api = useApiClient()
  const client = useQueryClient()
  const refresh = useRefreshOnError()
  return useMutation({
    mutationFn: async ({ id, ...body }: Answer & {
      message: OutboxMessage; editSession: string; idempotencyKey: string
    }) => itemOf(await api.patch(itemPath(id), body)),
    onSuccess: (item) => {
      client.setQueryData<OutboxItem>(customerCommsKeys.outboxItem(item.id), current =>
        current && current.revision > item.revision ? current : item)
      client.setQueriesData<InfiniteData<OutboxItemList>>(
        { queryKey: customerCommsKeys.outboxItems('').slice(0, -1) },
        (list) => list && ({
          ...list,
          pages: list.pages.map((page) => ({
            ...page, items: page.items.map((row) => row.id === item.id && row.revision <= item.revision ? item : row),
          })),
        }),
      )
    },
    onError: refresh,
  })
}

const useAnswer = <Body extends Answer>(action: string) => {
  const api = useApiClient()
  const settle = useSettle()
  const refresh = useRefreshOnError()
  return useMutation({
    mutationFn: async ({ id, ...body }: Body) => settle(itemOf(await api.post(`${itemPath(id)}/${action}`, body))),
    onError: refresh,
  })
}

export const useSendOutboxItem = () => useAnswer<Answer & { message: OutboxMessage }>('send')
export const useScheduleOutboxItem = () => useAnswer<Answer & { message: OutboxMessage; sendAt: string }>('schedule')
export const useUnscheduleOutboxItem = () => useAnswer<Answer>('unschedule')
export const useSkipOutboxItem = () => useAnswer<Answer>('skip')
export const useRestoreOutboxItem = () => useAnswer<Answer>('restore')
export const useSendBackOutboxItem = () => useAnswer<Answer & { note: string; everyWaiting: boolean }>('send-back')
