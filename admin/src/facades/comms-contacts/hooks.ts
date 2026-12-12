import { useMemo } from 'react'
import { useQuery, type QueryClient } from '@tanstack/react-query'
import { ApiClientError } from '@nessie/client-core'
import {
  CommsContactCountsSchema,
  CommsContactDetailSchema,
  CommsContactListResponseSchema,
  CommsContactMergeCrmSchema,
  CommsContactMergeResultSchema,
  CommsContactRecordLinkSchema,
  CommsContactSearchResponseSchema,
  CommsContactSplitResultSchema,
  CommsContactSuggestionListResponseSchema,
  CommsContactSuggestionSchema,
  CommsContactUnmergeResultSchema,
  type CommsContactCounts,
  type CommsContactDetail,
  type CommsContactListResponse,
  type CommsContactListRow,
  type CommsContactMergeInput,
  type CommsContactMergeResult,
  type CommsContactSuggestionListResponse,
  type CommsContactSummary,
  type CommsCustomerKey,
  type CommsCustomerSummary,
} from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { commsCrmKeys } from '../comms-crm/keys'
import { useCommsEndpoints } from '../comms/hooks'
import { customerCommsKeys } from '../comms/keys'
import { usePagedList } from '../pagination/usePagedList'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { commsContactKeys } from './keys'

export type {
  CommsContactDetail,
  CommsContactListRow,
  CommsContactMergeResult,
  CommsContactSuggestionListResponse,
}

const LIST_POLL_MS = 15_000
const DETAIL_POLL_MS = 10_000
const LINK_SUGGESTION_READ = 100
const path = (id: string) => encodeURIComponent(id)
const listRows = (data: CommsContactListResponse): CommsContactListRow[] => data.rows
const listMeta = (data: CommsContactListResponse) => data.meta
const quiet = () => undefined

const settleContacts = async (
  _d: unknown, _e: Error | null,
  _v: unknown, { queryClient }: { queryClient: QueryClient }
) => {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: commsContactKeys.all }),
    queryClient.invalidateQueries({ queryKey: commsCrmKeys.all }),
    queryClient.invalidateQueries({ queryKey: customerCommsKeys.all }),
  ])
}

export type ContactListFilters = {
  endpointId: string
  listId?: string
  q: string
  sort: 'lastSeen' | 'name'
  stage: string
  teamId: string
  view: 'people' | 'unlinked'
}

export const useContactList = (filters: ContactListFilters, enabled = true) =>
  usePagedList<CommsContactListRow, CommsContactListResponse>({
    preferenceKey: `contacts:${filters.listId ? 'list' : filters.view === 'unlinked' ? 'unlinked' : filters.stage || 'all'}`,
    backward: !filters.listId && filters.view === 'people' ? 'trail' : 'server',
    enabled,
    items: listRows,
    meta: listMeta,
    params: {
      endpointId: filters.endpointId || undefined,
      listId: filters.listId || undefined,
      q: filters.q || undefined,
      sort: filters.sort === 'lastSeen' ? undefined : filters.sort,
      stage: filters.stage || undefined,
      teamId: filters.teamId || undefined,
      view: filters.listId ? undefined : filters.view,
    },
    path: '/api/v1/comms/contacts',
    queryKey: commsContactKeys.list(filters.listId ? 'list' : filters.view),
    refetchInterval: LIST_POLL_MS,
    schema: CommsContactListResponseSchema,
  })

export const UNLINKED_PREVIEW_LIMIT = 5
export type UnlinkedPreviewFilters = { endpointId: string; q: string; teamId: string }

export const useUnlinkedContactsPreview = ({ endpointId, q, teamId }: UnlinkedPreviewFilters, enabled: boolean) =>
  useApiQuery<CommsContactListResponse>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) =>
      CommsContactListResponseSchema.parse(
        await api.get(
          withQueryParams('/api/v1/comms/contacts', {
            view: 'unlinked',
            limit: UNLINKED_PREVIEW_LIMIT,
            teamId,
            q,
            endpointId,
          }),
        ),
      ),
    queryKey: commsContactKeys.unlinkedPreview(teamId, q, endpointId),
    refetchInterval: LIST_POLL_MS,
  })

export const useContactCounts = (teamId = '', enabled = true) =>
  useApiQuery<CommsContactCounts>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) =>
      CommsContactCountsSchema.parse(await api.get(withQueryParams('/api/v1/comms/contacts/counts', { teamId }))),
    queryKey: commsContactKeys.counts(teamId),
    refetchInterval: LIST_POLL_MS,
  })

export const contactDetailQuery = (api: ReturnType<typeof useApiClient>, contactId: string | null) => ({
  enabled: Boolean(contactId),
  queryKey: commsContactKeys.detail(contactId ?? ''),
  refetchInterval: DETAIL_POLL_MS,
  queryFn: async (): Promise<CommsContactDetail> =>
    CommsContactDetailSchema.parse(await api.get(`/api/v1/comms/contacts/${path(contactId ?? '')}`)),
})

export const useContact = (contactId: string | null) => {
  const api = useApiClient()
  return useQuery<CommsContactDetail>(contactDetailQuery(api, contactId))
}

export const useContactSearch = (teamId: string, query: string) => {
  const q = query.trim()
  return useApiQuery({
    enabled: Boolean(teamId && q),
    keepPrevious: true,
    queryFn: async (api) =>
      CommsContactSearchResponseSchema.parse(await api.get(withQueryParams('/api/v1/comms/contacts/search', { teamId, q }))),
    queryKey: commsContactKeys.search(teamId, q),
  })
}

export type SuggestionPage = {
  page: number
  limit: number
  status: 'open' | 'dismissed'
  teamId: string
}

export const useContactSuggestions = ({ limit, page, status, teamId }: SuggestionPage, enabled = true) =>
  useApiQuery<CommsContactSuggestionListResponse>({
    enabled,
    keepPrevious: true,
    queryFn: async (api) =>
      CommsContactSuggestionListResponseSchema.parse(
        await api.get(withQueryParams('/api/v1/comms/contact-suggestions', { status, page: page + 1, limit, teamId })),
      ),
    queryKey: commsContactKeys.suggestions(teamId, status, page, limit),
    refetchInterval: LIST_POLL_MS,
  })

export const useOpenLinkSuggestions = (
  contacts: ReadonlyArray<Pick<CommsContactSummary, 'hasOpenSuggestion' | 'id'>>,
  teamId: string,
): ReadonlyMap<string, CommsCustomerSummary> => {
  const wanted = contacts.some((contact) => contact.hasOpenSuggestion)
  const suggestions = useContactSuggestions({ limit: LINK_SUGGESTION_READ, page: 0, status: 'open', teamId }, wanted)
  return useMemo(() => {
    const records = new Map<string, CommsCustomerSummary>()
    for (const suggestion of suggestions.data?.rows ?? []) {
      if (suggestion.kind === 'link' && suggestion.record && !records.has(suggestion.contact.id)) {
        records.set(suggestion.contact.id, suggestion.record)
      }
    }
    return records
  }, [suggestions.data])
}

export const useLinkContactRecord = (contactId: string) =>
  useApiMutation({
    mutationFn: async (api, input: { key: CommsCustomerKey; suggestionId?: string }) =>
      CommsContactRecordLinkSchema.parse(await api.put(`/api/v1/comms/contacts/${path(contactId)}/record-link`, input)),
    onError: quiet,
    onSettled: settleContacts,
  })

export const useUnlinkContactRecord = (contactId: string) =>
  useApiMutation({
    mutationFn: (api) => api.delete(`/api/v1/comms/contacts/${path(contactId)}/record-link`, { unlink: true }),
    onError: quiet,
    onSettled: settleContacts,
  })

export const useMergeContacts = () =>
  useApiMutation({
    mutationFn: async (api, { input, survivorId }: { input: CommsContactMergeInput; survivorId: string }) => {
      try {
        return CommsContactMergeResultSchema.parse(
          await api.post(`/api/v1/comms/contacts/${path(survivorId)}/merge`, input),
        )
      } catch (error) {
        if (error instanceof ApiClientError && error.code === 'CRM_APPROVAL_REQUIRED') {
          const result = CommsContactMergeResultSchema.safeParse(error.details)
          if (result.success) return result.data
        }
        throw error
      }
    },
    onError: quiet,
    onSettled: settleContacts,
  })

export const useSplitIdentity = (contactId: string) =>
  useApiMutation({
    mutationFn: async (api, identityId: string) =>
      CommsContactSplitResultSchema.parse(
        await api.post(`/api/v1/comms/contacts/${path(contactId)}/identities/${path(identityId)}/split`, { split: true }),
      ),
    onError: quiet,
    onSettled: settleContacts,
  })

export const useAnswerSuggestion = () =>
  useApiMutation({
    mutationFn: async (api, { id, to }: { id: string; to: 'dismissed' | 'open' }) =>
      CommsContactSuggestionSchema.parse(
        await api.post(
          `/api/v1/comms/contact-suggestions/${path(id)}/${to === 'dismissed' ? 'dismiss' : 'reopen'}`,
          to === 'dismissed' ? { dismiss: true } : { reopen: true },
        ),
      ),
    onError: quiet,
    onSettled: settleContacts,
  })

export const useUnmergeContact = () =>
  useApiMutation({
    mutationFn: async (api, mergeId: string) =>
      CommsContactUnmergeResultSchema.parse(
        await api.post(`/api/v1/comms/contact-merges/${path(mergeId)}/unmerge`, { unmerge: true }),
      ),
    onError: quiet,
    onSettled: settleContacts,
  })

export const useRetryCrmMerge = () =>
  useApiMutation({
    mutationFn: async (api, mergeId: string) =>
      CommsContactMergeCrmSchema.parse(
        (await api.post<{ crm: unknown }>(`/api/v1/comms/contact-merges/${path(mergeId)}/retry-crm`, { retry: true })).crm,
      ),
    onError: quiet,
    onSettled: settleContacts,
  })

export const useManagesEndpoint = (): ((endpointId: string) => boolean) => {
  const endpoints = useCommsEndpoints()
  return useMemo(() => {
    const managed = new Set(
      (endpoints.data?.endpoints ?? []).filter((endpoint) => endpoint.canManage).map((endpoint) => endpoint.id),
    )
    return (endpointId: string) => managed.has(endpointId)
  }, [endpoints.data])
}
